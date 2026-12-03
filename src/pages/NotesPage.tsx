import { useState, useMemo, useEffect, useRef, useCallback, type ReactNode } from 'react';
import { useUserData } from '@/hooks/useUserData';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { EmptyState } from '@/components/ui/Common';
import { formatShortDate } from '@/lib/spacedRepetition';
import type { Note } from '@/lib/supabase';

function safeNoteHtml(value: string) {
  if (!value) return '';
  const looksLikeHtml = /<\/?(h[1-3]|p|div|ul|ol|li|strong|b|em|i|u|br|span|font|img|hr|blockquote|table|thead|tbody|tr|th|td|a)\b/i.test(value);
  const escaped = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const source = looksLikeHtml ? value : escaped.replace(/\r?\n/g, '<br>');
  const doc = new DOMParser().parseFromString('<div>' + source + '</div>', 'text/html');
  const allowed = new Set(['H1','H2','H3','P','DIV','UL','OL','LI','STRONG','B','EM','I','U','BR','SPAN','FONT','HR','BLOCKQUOTE','TABLE','THEAD','TBODY','TR','TH','TD','A']);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const attr = (s: string) => esc(s).replace(/"/g, '&quot;');
  const clean = (node: Node): string => Array.from(node.childNodes).map(child => {
    if (child.nodeType === Node.TEXT_NODE) return esc(child.textContent ?? '');
    if (child.nodeType !== Node.ELEMENT_NODE) return '';
    const el = child as HTMLElement;
    if (el.tagName === 'IMG') {
      const path = el.getAttribute('data-note-image') ?? '';
      const src = el.getAttribute('src') ?? '';
      const alt = el.getAttribute('alt') ?? 'Note image';
      if (/^[a-f0-9-]{36}\/(?:drafts|[a-f0-9-]{36})\/[a-z0-9._-]+$/i.test(path)) return '<img data-note-image="' + attr(path) + '" alt="' + attr(alt) + '" />';
      if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src) && src.length <= 5500000) return '<img src="' + attr(src) + '" alt="' + attr(alt) + '" />';
      return '';
    }
    const inner = clean(el);
    if (!allowed.has(el.tagName)) return inner;
    if (el.tagName === 'DIV' || el.tagName === 'P') {
      if (!inner.trim() || inner === '<br>') return '';
      return '<p>' + inner + '</p>';
    }
    if (el.tagName === 'SPAN' || el.tagName === 'FONT') {
      const raw = el.getAttribute('style') ?? '';
      const safe = raw.split(';').map(x => x.trim()).filter(x =>
        /^(color|background-color|font-family|font-size):\s*(#[0-9a-f]{3,8}|rgba?\([0-9.,%\s]+\)|[a-z0-9 ,.'-]+)$/i.test(x)
      ).join(';');
      const legacyColor = el.getAttribute('color');
      const color = legacyColor && /^#[0-9a-f]{3,8}$/i.test(legacyColor) && !/color:/i.test(safe) ? 'color:' + legacyColor : '';
      const sizes: Record<string,string> = {'1':'0.75rem','2':'0.875rem','3':'1rem','4':'1.125rem','5':'1.375rem','6':'1.75rem','7':'2rem'};
      const size = el.tagName === 'FONT' ? sizes[el.getAttribute('size') ?? ''] : '';
      const style = [safe, color, size && !/font-size:/i.test(safe) ? 'font-size:' + size : ''].filter(Boolean).join(';');
      return '<span' + (style ? ' style="' + attr(style) + '"' : '') + '>' + inner + '</span>';
    }
    if (el.tagName === 'BR') return '<br>';
    if (el.tagName === 'HR') return '<hr>';
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') ?? '';
      if (href.startsWith('https://') || href.startsWith('http://') || href.startsWith('mailto:')) return '<a href="' + attr(href) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>';
      return inner;
    }
    return '<' + el.tagName.toLowerCase() + '>' + inner + '</' + el.tagName.toLowerCase() + '>';
  }).join('');
  return clean(doc.body.firstElementChild ?? doc.body).replace(/(?:<p><br><\/p>)+/g, '');
}

import {
  StickyNote, Plus, Trash2, Search, Pin, Bold, Italic, Underline,
  List as ListIcon, Heading, Image as ImageIcon, Eye, Save, X, Maximize2, Minimize2, Folder,
  ChevronDown, ChevronRight, Check, Clock, AlignLeft, AlignCenter, AlignRight,
  AlignJustify, ListOrdered, Quote, Link2, Table2, Minus, Printer, Download,
  RemoveFormatting, Search as SearchIcon, Replace, SpellCheck, FileText
} from 'lucide-react';

export function NotesPage() {
  const data = useUserData();
  const { user } = useAuth();
  const [search, setSearch] = useState('');
  const [filterSubject, setFilterSubject] = useState('all');
  const [selected, setSelected] = useState<Note | null>(null);
  const [creating, setCreating] = useState(false);
  const [initialTitle, setInitialTitle] = useState('');
  const [preview, setPreview] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [draftNonce, setDraftNonce] = useState(0);
  const folderStorageKey = `studytrack:notes-folders:${user?.id ?? 'guest'}`;
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(folderStorageKey) ?? '[]');
      return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(folderStorageKey, JSON.stringify(Array.from(openFolders)));
    } catch {
      // Folder state is a convenience; notes remain stored in Supabase.
    }
  }, [folderStorageKey, openFolders]);

  const toggleFolder = (folderId: string) => {
    setOpenFolders(previous => {
      const next = new Set(previous);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      try {
        localStorage.setItem(folderStorageKey, JSON.stringify(Array.from(next)));
      } catch {
        // The folder still toggles for this visit if storage is unavailable.
      }
      return next;
    });
  };

  const filtered = useMemo(() => [...data.notes]
    .sort((a,b) => Number(b.pinned)-Number(a.pinned) || new Date(b.updated_at).getTime()-new Date(a.updated_at).getTime())
    .filter(n => (filterSubject === 'all' || n.subject_id === filterSubject) &&
      (!search || n.title.toLowerCase().includes(search.toLowerCase()) || n.content.toLowerCase().includes(search.toLowerCase()))),
  [data.notes, filterSubject, search]);

  const noteGroups = useMemo(() => {
    const groups = data.subjects.map(subject => ({
      id: subject.id,
      name: subject.name,
      topicGroups: data.topics.filter(topic => topic.subject_id === subject.id)
        .map(topic => ({ id: topic.id, name: topic.name, notes: filtered.filter(note => note.subject_id === subject.id && note.topic_id === topic.id) }))
        .filter(group => group.notes.length > 0),
      unassigned: filtered.filter(note => note.subject_id === subject.id && !note.topic_id),
    })).filter(group => group.topicGroups.length > 0 || group.unassigned.length > 0);
    const noSubject = filtered.filter(note => !note.subject_id);
    if (noSubject.length) groups.push({ id: 'no-subject', name: 'Unsorted notes', topicGroups: [], unassigned: noSubject });
    return groups;
  }, [filtered, data.subjects, data.topics]);

  const newNote = () => { setDraftNonce(value => value + 1); setSelected(null); setInitialTitle(''); setCreating(true); setPreview(false); };
  const quickNote = () => { const stamp=new Date().toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}); setDraftNonce(value => value + 1); setSelected(null); setInitialTitle('Quick note · '+stamp); setCreating(true); setPreview(false); };
  const saveNote = async (payload: {title:string;content:string;subject_id:string|null;topic_id:string|null}, id?:string) => {
    if (!user) throw new Error('You need to be signed in to save notes.');
    const result = id
      ? await supabase.from('notes').update({...payload,updated_at:new Date().toISOString()}).eq('id',id).select('*').single()
      : await supabase.from('notes').insert({...payload,user_id:user.id}).select('*').single();
    if (result.error) throw result.error;
    setSelected(result.data as Note); setCreating(false); await data.refresh();
    return result.data as Note;
  };
  const autoSaveNote = useCallback(async (payload: {title:string;content:string;subject_id:string|null;topic_id:string|null}, id?:string) => {
    if (!user) throw new Error('You need to be signed in to save notes.');
    const result = id
      ? await supabase.from('notes').update({...payload,updated_at:new Date().toISOString()}).eq('id',id).eq('user_id',user.id).select('*').single()
      : await supabase.from('notes').insert({...payload,user_id:user.id}).select('*').single();
    if (result.error) throw result.error;
    if (!id) await data.refresh();
    return result.data as Note;
  }, [user, data.refresh]);
  const removeNote = async () => {
    if (!deleteId) return;
    const {error} = await supabase.from('notes').delete().eq('id',deleteId);
    if (error) console.error(error);
    if (selected?.id === deleteId) {setSelected(null);setCreating(false);}
    setDeleteId(null); await data.refresh();
  };
  const togglePin = async (note:Note) => {
    const {error}=await supabase.from('notes').update({pinned:!note.pinned}).eq('id',note.id);
    if (!error) await data.refresh();
  };

  return <div className="notes-page notes-workspace">
    <div className="notes-heading">
      <div><p className="notes-eyebrow">KNOWLEDGE</p><h1>Notes</h1><p>Long-form notes linked to your subjects and topics.</p></div>
      <div className="notes-heading-actions"><button className="btn btn-secondary" onClick={quickNote}><StickyNote size={15}/> Quick note</button><button className="btn btn-primary notes-new-button" onClick={newNote}><Plus size={16}/> New note</button></div>
    </div>
    <div className="notes-layout">
      <aside className="notes-library">
        <div className="notes-library-controls">
          <div className="notes-search"><Search size={16}/><input placeholder="Search notes..." value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<button onClick={()=>setSearch('')} aria-label="Clear search"><X size={14}/></button>}</div>
          <select className="input" value={filterSubject} onChange={e=>setFilterSubject(e.target.value)}>
            <option value="all">All subjects</option>{data.subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="notes-list">
          {filtered.length===0 ?
            <EmptyState icon={<StickyNote size={32}/>} title="No notes found" description={search||filterSubject!=='all'?'Try changing your search or filter.':'Create your first note to get started.'} action={<button className="btn btn-primary" onClick={newNote}><Plus size={15}/> New note</button>}/> :
            noteGroups.map(group=><details key={group.id} className="notes-folder" open={openFolders.has('subject:'+group.id)}>
              <summary onClick={event=>{event.preventDefault();toggleFolder('subject:'+group.id);}}><Folder size={14}/><strong>{group.name}</strong><span>{group.topicGroups.reduce((total,topic)=>total+topic.notes.length,0)+group.unassigned.length}</span></summary>
              <div className="notes-folder-content">
                {group.topicGroups.map(topic=><details key={topic.id} className="notes-topic-folder" open={openFolders.has('topic:'+topic.id)}>
                  <summary onClick={event=>{event.preventDefault();toggleFolder('topic:'+topic.id);}}><Folder size={13}/><span>{topic.name}</span><span>{topic.notes.length}</span></summary>
                  {topic.notes.map(note=><div key={note.id} className={'notes-list-item '+(selected?.id===note.id?'selected':'')} onClick={()=>{setSelected(note);setCreating(false);setPreview(false);}}>
                    <div className="notes-list-item-top"><strong>{note.title||'Untitled note'}</strong><div className="notes-list-actions">
                      <button title={note.pinned?'Unpin note':'Pin note'} onClick={e=>{e.stopPropagation();void togglePin(note);}}><Pin size={13} className={note.pinned?'text-brand-500':''}/></button>
                      <button title="Delete note" onClick={e=>{e.stopPropagation();setDeleteId(note.id);}}><Trash2 size={13}/></button>
                    </div></div>
                    <p>{note.content.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(0,100)||'No content yet'}</p>
                    <div className="notes-list-meta"><span>{group.name} / {topic.name}</span><span>{formatShortDate(note.updated_at)}</span></div>
                  </div>)}
                </details>)}
                {group.unassigned.map(note=><div key={note.id} className={'notes-list-item '+(selected?.id===note.id?'selected':'')} onClick={()=>{setSelected(note);setCreating(false);setPreview(false);}}>
                  <div className="notes-list-item-top"><strong>{note.title||'Untitled note'}</strong><div className="notes-list-actions">
                    <button title={note.pinned?'Unpin note':'Pin note'} onClick={e=>{e.stopPropagation();void togglePin(note);}}><Pin size={13} className={note.pinned?'text-brand-500':''}/></button>
                    <button title="Delete note" onClick={e=>{e.stopPropagation();setDeleteId(note.id);}}><Trash2 size={13}/></button>
                  </div></div>
                  <p>{note.content.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(0,100)||'No content yet'}</p>
                  <div className="notes-list-meta"><span>{group.name}</span><span>{formatShortDate(note.updated_at)}</span></div>
                </div>)}
              </div>
            </details>)
          }
        </div>
      </aside>
      <main className="notes-editor-panel">
        {selected || creating ? <NoteEditor key={selected?.id??('new-'+draftNonce)} draftNonce={draftNonce} note={selected} initialTitle={initialTitle} subjects={data.subjects} topics={data.topics} userId={user?.id??''} preview={preview} onPreview={()=>setPreview(v=>!v)} onSave={saveNote} onAutoSave={autoSaveNote} onCancel={()=>{setSelected(null);setCreating(false);setPreview(false);}} onDelete={()=>selected&&setDeleteId(selected.id)}/> :
          <div className="notes-editor-empty"><StickyNote size={34}/><h2>Select a note</h2><p>Choose a note from the left, or create a new one.</p><button className="btn btn-primary" onClick={newNote}><Plus size={16}/> New note</button></div>}
      </main>
    </div>
    {deleteId&&<div className="notes-confirm-backdrop"><div className="notes-confirm"><h3>Delete note?</h3><p>This note will be permanently deleted.</p><div><button className="btn btn-secondary" onClick={()=>setDeleteId(null)}>Cancel</button><button className="btn btn-danger" onClick={()=>void removeNote()}>Delete note</button></div></div></div>}
  </div>;
}

const highlightColors = ['#fff2a8','#ffd6a5','#ffcad4','#e4c1f9','#cddafd','#bde0fe','#caffbf','#d8f3dc'];
function NoteEditor({note,initialTitle,subjects,topics,userId,draftNonce,preview,onPreview,onSave,onAutoSave,onCancel,onDelete}:{
  note:Note|null;initialTitle:string;subjects:any[];topics:any[];userId:string;draftNonce:number;preview:boolean;onPreview:()=>void;onSave:(p:{title:string;content:string;subject_id:string|null;topic_id:string|null},id?:string)=>Promise<Note>;onAutoSave:(p:{title:string;content:string;subject_id:string|null;topic_id:string|null},id?:string)=>Promise<Note>;onCancel:()=>void;onDelete:()=>void;
}) {
  const [title,setTitle]=useState(note?.title??initialTitle);
  const [subjectId,setSubjectId]=useState(note?.subject_id??'');
  const [topicId,setTopicId]=useState(note?.topic_id??'');
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [savedNoteId,setSavedNoteId]=useState<string|null>(note?.id??null);
  const [draftHtml,setDraftHtml]=useState(note?.content??'');
  const draftHtmlRef=useRef(note?.content??'');
  const lastAutoSavedRef=useRef(note?JSON.stringify({title:note.title.trim()||'Untitled note',content:safeNoteHtml(note.content),subject_id:note.subject_id??null,topic_id:note.topic_id??null}):'');
  const [autoSaveStatus,setAutoSaveStatus]=useState<'idle'|'saving'|'saved'|'error'>('idle');
  const editorRef=useRef<HTMLDivElement>(null);
  const imageInputRef=useRef<HTMLInputElement>(null);
  const [expanded,setExpanded]=useState(false);
  const [toolbarTab,setToolbarTab]=useState<'home'|'insert'|'layout'|'review'>('home');
  const [pageView,setPageView]=useState(false);
  const [spellcheck,setSpellcheck]=useState(true);
  const [lineSpacing,setLineSpacing]=useState('1.65');
  const [findText,setFindText]=useState('');
  const [replaceText,setReplaceText]=useState('');
  const [showFind,setShowFind]=useState(false);
  const [findMessage,setFindMessage]=useState('');
  const [tableRows,setTableRows]=useState(3);
  const [tableColumns,setTableColumns]=useState(3);
  const [activeFormats,setActiveFormats]=useState<Record<string,boolean>>({});
  const [activeHighlight,setActiveHighlight]=useState('');
  const savedSelectionRef=useRef<Range|null>(null);
  const savedNoteIdRef=useRef<string|null>(note?.id??null);
  const latestPayloadRef=useRef({title:title.trim()||'Untitled note',content:safeNoteHtml(draftHtml),subject_id:subjectId||null,topic_id:topicId||null});
  const saveQueueRef=useRef<Promise<void>>(Promise.resolve());
  const signatureRef=useRef('');
  const draftKey='studytrack-note-draft:'+userId+':'+(note?.id??('new-'+draftNonce));
  const queueSave=useCallback((payload:{title:string;content:string;subject_id:string|null;topic_id:string|null})=>{
    const signature=JSON.stringify(payload);
    signatureRef.current=signature;
    saveQueueRef.current=saveQueueRef.current.then(async()=>{
      const saved=await onAutoSave(payload,savedNoteIdRef.current??note?.id??undefined);
      savedNoteIdRef.current=saved.id;
      setSavedNoteId(saved.id);
      if(signatureRef.current===signature){lastAutoSavedRef.current=signature;setAutoSaveStatus('saved');setError('');}
    }).catch(e=>{setAutoSaveStatus('error');setError('Autosave failed: '+(e instanceof Error?e.message:'Please try again. Your draft is still available.'));});
    return saveQueueRef.current;
  },[onAutoSave,note?.id]);
  useEffect(()=>{try{const raw=localStorage.getItem(draftKey);if(raw){const draft=JSON.parse(raw) as {title?:string;content?:string;subjectId?:string;topicId?:string;updatedAt?:number};if((draft.updatedAt??0)>new Date(note?.updated_at??0).getTime()){if(draft.title!==undefined)setTitle(draft.title);if(draft.content!==undefined){draftHtmlRef.current=draft.content;if(editorRef.current)editorRef.current.innerHTML=safeNoteHtml(draft.content);setDraftHtml(draft.content);}if(draft.subjectId!==undefined)setSubjectId(draft.subjectId);if(draft.topicId!==undefined)setTopicId(draft.topicId);}}}catch{/* Ignore an invalid local recovery draft. */}},[draftKey]);
  useEffect(()=>{latestPayloadRef.current={title:title.trim()||'Untitled note',content:safeNoteHtml(draftHtml),subject_id:subjectId||null,topic_id:topicId||null};try{localStorage.setItem(draftKey,JSON.stringify({title,content:draftHtml,subjectId,topicId,updatedAt:Date.now()}));}catch{/* Supabase autosave remains the primary store. */}},[title,draftHtml,subjectId,topicId,draftKey]);
  useEffect(()=>{savedNoteIdRef.current=savedNoteId;},[savedNoteId]);
  useEffect(()=>()=>{const payload=latestPayloadRef.current;if(payload.title.trim()||payload.content.replace(/<[^>]*>/g,' ').trim())void queueSave(payload);},[queueSave]);
  useEffect(()=>{let cancelled=false;const load=async()=>{const editor=editorRef.current;if(!editor)return;editor.innerHTML=safeNoteHtml(draftHtmlRef.current);const imgs=Array.from(editor.querySelectorAll<HTMLImageElement>('img[data-note-image]'));await Promise.all(imgs.map(async img=>{const path=img.dataset.noteImage;if(!path)return;const {data}=await supabase.storage.from('note-images').createSignedUrl(path,3600);if(!cancelled&&data?.signedUrl)img.src=data.signedUrl;}));if(!cancelled){draftHtmlRef.current=editor.innerHTML;setDraftHtml(editor.innerHTML);}};void load();return()=>{cancelled=true;};},[note?.id,preview]);
  useEffect(()=>{
    const payload=latestPayloadRef.current;
    const hasUserContent=Boolean(title.trim()||payload.content.replace(/<[^>]*>/g,' ').trim());
    if(!hasUserContent)return;
    const signature=JSON.stringify(payload);
    if(signature===lastAutoSavedRef.current)return;
    const timer=window.setTimeout(()=>{setAutoSaveStatus('saving');void queueSave(payload);},450);
    return()=>window.clearTimeout(timer);
  },[title,subjectId,topicId,draftHtml,onAutoSave,queueSave]);
  const rememberEditorSelection = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount && editorRef.current?.contains(selection.anchorNode)) {
      savedSelectionRef.current = selection.getRangeAt(0).cloneRange();
    }
  };
  const restoreEditorSelection = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const range = savedSelectionRef.current;
    if (range && editor.contains(range.commonAncestorContainer)) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  };
  const updateDraftFromEditor = () => {
    const editor = editorRef.current;
    if (!editor) return;
    draftHtmlRef.current = editor.innerHTML;
    setDraftHtml(editor.innerHTML);
    latestPayloadRef.current = { ...latestPayloadRef.current, content: safeNoteHtml(editor.innerHTML) };
  };
  const syncToolbarState = useCallback(() => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.anchorNode || !editor.contains(selection.anchorNode)) return;
    if (selection.rangeCount) savedSelectionRef.current = selection.getRangeAt(0).cloneRange();
    const commands = ['bold','italic','underline','strikeThrough','justifyLeft','justifyCenter','justifyRight','justifyFull','insertUnorderedList','insertOrderedList'];
    const next: Record<string,boolean> = {};
    commands.forEach(command => {
      try { next[command] = document.queryCommandState(command); }
      catch { next[command] = false; }
    });
    setActiveFormats(next);
    try {
      const current = document.queryCommandValue('hiliteColor').toLowerCase().replace(/\s/g,'');
      const selectedColor = highlightColors.find(color => {
        const hex = color.slice(1);
        const rgb = `rgb(${parseInt(hex.slice(0,2),16)},${parseInt(hex.slice(2,4),16)},${parseInt(hex.slice(4,6),16)})`;
        return current === rgb || current === color;
      });
      setActiveHighlight(selectedColor ?? '');
    } catch {
      setActiveHighlight('');
    }
  }, []);
  useEffect(() => {
    document.addEventListener('selectionchange', syncToolbarState);
    return () => document.removeEventListener('selectionchange', syncToolbarState);
  }, [syncToolbarState]);
  const format=(cmd:string,val?:string)=>{
    restoreEditorSelection();
    document.execCommand(cmd,false,val);
    updateDraftFromEditor();
    syncToolbarState();
  };
  const applyTextSize=(value:string)=>{
    restoreEditorSelection();
    const editor=editorRef.current;
    if(!editor)return;
    document.execCommand('fontSize',false,value);
    const sizes:Record<string,string>={'1':'0.75rem','2':'0.875rem','3':'1rem','4':'1.125rem','5':'1.375rem','6':'1.75rem','7':'2rem'};
    editor.querySelectorAll<HTMLElement>(`font[size="${value}"]`).forEach(font=>{
      const span=document.createElement('span');
      span.style.fontSize=sizes[value]??'1rem';
      while(font.firstChild)span.appendChild(font.firstChild);
      font.replaceWith(span);
    });
    updateDraftFromEditor();
    rememberEditorSelection();
    syncToolbarState();
  };
  const editorStats=useMemo(()=>{
    const source=(draftHtml||'').replace('</p>',' ').split('</p>').join(' ').split('</div>').join(' ').split('</li>').join(' ').split('</h1>').join(' ').split('</h2>').join(' ').split('</h3>').join(' ').split('<br>').join(' ');
    const doc=new DOMParser().parseFromString(source,'text/html');
    const text=(doc.body.innerText||doc.body.textContent||'').split(String.fromCharCode(160)).join(' ').split(String.fromCharCode(10)).join(' ').split(String.fromCharCode(13)).join(' ').split(String.fromCharCode(9)).join(' ').trim();
    return {text,words:text?text.split(' ').filter(Boolean).length:0,paragraphs:doc.body.querySelectorAll('p,div,h1,h2,h3,li,blockquote').length};
  },[draftHtml]);
  const editorText=editorStats.text;
  const wordCount=editorStats.words;
  const characterCount=editorText.length;
  const characterCountNoSpaces=editorText.split(' ').join('').length;
  const paragraphCount=editorStats.paragraphs;
  const pageCount=Math.max(1,Math.ceil(wordCount/500));
  const insertHtml=(html:string)=>{restoreEditorSelection();document.execCommand('insertHTML',false,html);updateDraftFromEditor();rememberEditorSelection();};
  const insertLink=()=>{const url=window.prompt('Enter a web address (https://...) or email link:');if(!url)return;const value=url.trim();const safe=value.startsWith('https://')||value.startsWith('http://')||value.startsWith('mailto:')?value:'https://'+value;format('createLink',safe);if(editorRef.current){draftHtmlRef.current=editorRef.current.innerHTML;setDraftHtml(draftHtmlRef.current);}};
  const insertTable=()=>insertHtml('<table><tbody>'+Array.from({length:tableRows},()=>'<tr>'+Array.from({length:tableColumns},()=>'<td><br></td>').join('')+'</tr>').join('')+'</tbody></table><p><br></p>');
  const applyLineSpacing=(value:string)=>{setLineSpacing(value);restoreEditorSelection();const selection=window.getSelection();let node=selection?.anchorNode?.nodeType===Node.TEXT_NODE?selection.anchorNode.parentElement:selection?.anchorNode as HTMLElement|null;const block=node?.closest('p,div,li,h1,h2,h3,blockquote') as HTMLElement|null;if(block&&editorRef.current?.contains(block))block.style.lineHeight=value;else if(editorRef.current)editorRef.current.style.lineHeight=value;draftHtmlRef.current=editorRef.current?.innerHTML??draftHtmlRef.current;setDraftHtml(draftHtmlRef.current);};
  const findNext=()=>{const editor=editorRef.current;const term=findText.trim();if(!editor||!term){setFindMessage('Enter text to find.');return;}const walker=document.createTreeWalker(editor,NodeFilter.SHOW_TEXT);const nodes:Text[]=[];while(walker.nextNode())nodes.push(walker.currentNode as Text);const selection=window.getSelection();let started=!(selection?.anchorNode&&editor.contains(selection.anchorNode));let found=false;for(const node of nodes){const value=node.textContent??'';let from=0;if(!started&&selection?.anchorNode===node){from=selection.anchorOffset;started=true;}else if(!started)continue;const index=value.toLocaleLowerCase().indexOf(term.toLocaleLowerCase(),from);if(index>=0){const range=document.createRange();range.setStart(node,index);range.setEnd(node,index+term.length);selection?.removeAllRanges();selection?.addRange(range);editor.focus();found=true;break;}}if(!found){for(const node of nodes){const index=(node.textContent??'').toLocaleLowerCase().indexOf(term.toLocaleLowerCase());if(index>=0){const range=document.createRange();range.setStart(node,index);range.setEnd(node,index+term.length);selection?.removeAllRanges();selection?.addRange(range);editor.focus();found=true;break;}}}setFindMessage(found?'Match selected.':'No more matches found.');};
  const replaceCurrent=()=>{const selection=window.getSelection();if(!selection?.rangeCount||!editorRef.current?.contains(selection.anchorNode)||selection.toString().toLocaleLowerCase()!==findText.toLocaleLowerCase()){findNext();return;}document.execCommand('insertText',false,replaceText);if(editorRef.current){draftHtmlRef.current=editorRef.current.innerHTML;setDraftHtml(draftHtmlRef.current);}setFindMessage('Current match replaced.');};
  const exportHtml=()=>{const content=safeNoteHtml(editorRef.current?.innerHTML??draftHtmlRef.current);const html='<!doctype html><html><head><meta charset="utf-8"><title>'+title.replace(/[&<>"]/g,'')+'</title><style>body{font:16px/1.7 Arial,sans-serif;max-width:850px;margin:50px auto;padding:0 28px;color:#172033}table{border-collapse:collapse;width:100%}td,th{border:1px solid #aaa;padding:8px}blockquote{border-left:4px solid #888;padding-left:16px;color:#555}img{max-width:100%;height:auto}</style></head><body><h1>'+title.replace(/[&<>"]/g,'')+'</h1>'+content+'</body></html>';const blob=new Blob([html],{type:'text/html;charset=utf-8'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=(title.trim()||'StudyTrack note').replace(/[^a-z0-9 _-]/gi,'').trim()+'.html';link.click();URL.revokeObjectURL(url);};
  const printNote=()=>{const content=safeNoteHtml(editorRef.current?.innerHTML??draftHtmlRef.current);const popup=window.open('','_blank');if(!popup){setError('Your browser blocked the print window. Allow pop-ups for StudyTrack to print.');return;}popup.document.write('<!doctype html><html><head><title>'+title.replace(/[&<>"]/g,'')+'</title><style>body{font:12pt/1.6 Arial,sans-serif;max-width:800px;margin:30px auto;color:#111}h1{font-size:22pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #888;padding:7px}img{max-width:100%;height:auto}@page{margin:20mm}</style></head><body><h1>'+title.replace(/[&<>"]/g,'')+'</h1>'+content+'</body></html>');popup.document.close();popup.focus();popup.print();};
  const ensureSavedForImage=async()=>{if(savedNoteId)return savedNoteId;if(!userId)throw new Error('Sign in before adding images.');const payload={user_id:userId,title:title.trim()||'Untitled note',content:safeNoteHtml(editorRef.current?.innerHTML??draftHtmlRef.current),subject_id:subjectId||null,topic_id:topicId||null};const {data:created,error:createError}=await supabase.from('notes').insert(payload).select('id').single();if(createError||!created)throw createError??new Error('Could not prepare the note for its image.');setSavedNoteId(created.id);savedNoteIdRef.current=created.id;return created.id;};
  const addImage=async(file?:File)=>{if(!file)return;if(!['image/png','image/jpeg','image/gif','image/webp'].includes(file.type)||file.size>5*1024*1024){setError('Choose a PNG, JPG, GIF or WebP image smaller than 5 MB.');return;}try{setError('');const id=await ensureSavedForImage();const ext=file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g,'')||'png';const path=userId+'/'+id+'/'+crypto.randomUUID()+'.'+ext;const {error:uploadError}=await supabase.storage.from('note-images').upload(path,file,{upsert:false,contentType:file.type});if(uploadError)throw uploadError;const {data:signed,error:signedError}=await supabase.storage.from('note-images').createSignedUrl(path,3600);if(signedError||!signed?.signedUrl)throw signedError??new Error('Could not create image preview URL.');const img=document.createElement('img');img.src=signed.signedUrl;img.alt=file.name;img.dataset.noteImage=path;img.style.maxWidth='100%';img.style.height='auto';editorRef.current?.focus();const sel=window.getSelection();if(sel?.rangeCount&&editorRef.current?.contains(sel.anchorNode)){const range=sel.getRangeAt(0);range.deleteContents();range.insertNode(img);range.setStartAfter(img);range.collapse(true);sel.removeAllRanges();sel.addRange(range);}else editorRef.current?.appendChild(img);draftHtmlRef.current=editorRef.current?.innerHTML??draftHtmlRef.current;setDraftHtml(draftHtmlRef.current);}catch(e){setError('Image upload failed: '+(e instanceof Error?e.message:'Please try again.'));}};
  const save=async()=>{if(!title.trim()){setError('Please add a title first.');return;}setSaving(true);setError('');try{const content=safeNoteHtml(editorRef.current?.innerHTML??draftHtmlRef.current);await onSave({title:title.trim(),content,subject_id:subjectId||null,topic_id:topicId||null},savedNoteId??note?.id??undefined);}catch(e){setError('Could not save note: '+(e instanceof Error?e.message:'Please try again.'));}finally{setSaving(false);}};
  return <div className={'notes-editor '+(expanded?'notes-editor-expanded':'')}>
    <div className="notes-editor-top"><input className="notes-title-input" placeholder="Note title" value={title} onChange={e=>{setTitle(e.target.value);latestPayloadRef.current={...latestPayloadRef.current,title:e.target.value.trim()||'Untitled note'};}}/><div className="notes-editor-top-actions"><button className="btn btn-secondary" onClick={()=>setExpanded(v=>!v)} title={expanded?'Minimise editor':'Open full-screen editor'}>{expanded?<Minimize2 size={15}/>:<Maximize2 size={15}/>}<span>{expanded?'Minimise':'Expand'}</span></button><button className="btn btn-secondary" onClick={onPreview}><Eye size={15}/>{preview?'Edit':'Preview'}</button><button className="btn btn-primary" onClick={()=>void save()} disabled={saving||!title.trim()}><Save size={15}/>{saving?'Saving...':'Save'}</button></div></div>
    <div className="notes-link-selects"><select className="input" value={subjectId} onChange={e=>{setSubjectId(e.target.value);setTopicId('');latestPayloadRef.current={...latestPayloadRef.current,subject_id:e.target.value||null,topic_id:null};}}><option value="">No subject</option>{subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><TopicPicker
      subjectId={subjectId}
      topics={topics}
      topicId={topicId}
      userId={userId}
      onChange={id=>{setTopicId(id);latestPayloadRef.current={...latestPayloadRef.current,topic_id:id||null};}}
    /></div>
    {!preview&&<>
      <div className="notes-word-ribbon">
        <div className="notes-ribbon-tabs" role="tablist" aria-label="Document tools">
          {(['home','insert','layout','review'] as const).map(tab=><button key={tab} type="button" role="tab" aria-selected={toolbarTab===tab} className={toolbarTab===tab?'active':''} onClick={()=>setToolbarTab(tab)}>{tab==='home'?'Home':tab==='insert'?'Insert':tab==='layout'?'Layout':'Review'}</button>)}
          <button type="button" className="notes-find-toggle" onClick={()=>setShowFind(v=>!v)}><SearchIcon size={14}/> Find</button>
        </div>
        {toolbarTab==='home'&&<div className="notes-format-toolbar notes-ribbon-content">
          <div className="notes-ribbon-group">
            <div className="notes-ribbon-row">
              <select aria-label="Font family" title="Font family" defaultValue="Arial" onMouseDown={rememberEditorSelection} onChange={e=>format('fontName',e.target.value)}><option value="Arial">Arial</option><option value="Calibri">Calibri</option><option value="Aptos">Aptos</option><option value="Georgia">Georgia</option><option value="Times New Roman">Times New Roman</option><option value="Verdana">Verdana</option><option value="Courier New">Courier New</option></select>
              <select aria-label="Text size" title="Text size" defaultValue="3" onMouseDown={rememberEditorSelection} onChange={e=>applyTextSize(e.target.value)}><option value="1">8 pt</option><option value="2">10 pt</option><option value="3">12 pt</option><option value="4">14 pt</option><option value="5">18 pt</option><option value="6">24 pt</option><option value="7">36 pt</option></select>
            </div>
            <div className="notes-ribbon-row">
              <button type="button" title="Bold" className={activeFormats.bold?'active':''} aria-pressed={!!activeFormats.bold} onMouseDown={e=>e.preventDefault()} onClick={()=>format('bold')}><Bold size={15}/></button>
              <button type="button" title="Italic" className={activeFormats.italic?'active':''} aria-pressed={!!activeFormats.italic} onMouseDown={e=>e.preventDefault()} onClick={()=>format('italic')}><Italic size={15}/></button>
              <button type="button" title="Underline" className={activeFormats.underline?'active':''} aria-pressed={!!activeFormats.underline} onMouseDown={e=>e.preventDefault()} onClick={()=>format('underline')}><Underline size={15}/></button>
              <button type="button" title="Strikethrough" className={activeFormats.strikeThrough?'active':''} aria-pressed={!!activeFormats.strikeThrough} onMouseDown={e=>e.preventDefault()} onClick={()=>format('strikeThrough')}><span style={{textDecoration:'line-through'}}>ab</span></button>
              <button title="Text colour" className="notes-color-button">A<input aria-label="Text colour" type="color" onMouseDown={rememberEditorSelection} onChange={e=>format('foreColor',e.target.value)}/></button>
              <div className="notes-highlight-colors" title="Text highlight">{highlightColors.map(c=><button key={c} type="button" className={activeHighlight===c?'active':''} style={{background:c}} aria-label={'Highlight '+c} aria-pressed={activeHighlight===c} onMouseDown={e=>e.preventDefault()} onClick={()=>format('hiliteColor',c)}/>)}</div>
            </div>
          </div>
          <span className="notes-ribbon-divider"/>
          <div className="notes-ribbon-group">
            <div className="notes-ribbon-row">
              <select aria-label="Paragraph style" defaultValue="P" onMouseDown={rememberEditorSelection} onChange={e=>format('formatBlock',e.target.value)}><option value="P">Normal</option><option value="H1">Title</option><option value="H2">Heading 1</option><option value="H3">Heading 2</option><option value="BLOCKQUOTE">Quote</option></select>
            </div>
            <div className="notes-ribbon-row">
              <button title="Align left" className={activeFormats.justifyLeft?'active':''} aria-pressed={!!activeFormats.justifyLeft} onMouseDown={e=>e.preventDefault()} onClick={()=>format('justifyLeft')}><AlignLeft size={15}/></button>
              <button title="Centre" className={activeFormats.justifyCenter?'active':''} aria-pressed={!!activeFormats.justifyCenter} onMouseDown={e=>e.preventDefault()} onClick={()=>format('justifyCenter')}><AlignCenter size={15}/></button>
              <button title="Align right" className={activeFormats.justifyRight?'active':''} aria-pressed={!!activeFormats.justifyRight} onMouseDown={e=>e.preventDefault()} onClick={()=>format('justifyRight')}><AlignRight size={15}/></button>
              <button title="Justify" className={activeFormats.justifyFull?'active':''} aria-pressed={!!activeFormats.justifyFull} onMouseDown={e=>e.preventDefault()} onClick={()=>format('justifyFull')}><AlignJustify size={15}/></button>
              <button title="Bulleted list" className={activeFormats.insertUnorderedList?'active':''} aria-pressed={!!activeFormats.insertUnorderedList} onMouseDown={e=>e.preventDefault()} onClick={()=>format('insertUnorderedList')}><ListIcon size={15}/></button>
              <button title="Numbered list" className={activeFormats.insertOrderedList?'active':''} aria-pressed={!!activeFormats.insertOrderedList} onMouseDown={e=>e.preventDefault()} onClick={()=>format('insertOrderedList')}><ListOrdered size={15}/></button>
            </div>
          </div>
          <span className="notes-ribbon-divider"/>
          <div className="notes-ribbon-group">
            <div className="notes-ribbon-row">
              <button title="Undo" onMouseDown={e=>e.preventDefault()} onClick={()=>format('undo')}>↶</button>
              <button title="Redo" onMouseDown={e=>e.preventDefault()} onClick={()=>format('redo')}>↷</button>
              <button title="Clear formatting" onMouseDown={e=>e.preventDefault()} onClick={()=>format('removeFormat')}><RemoveFormatting size={15}/></button>
            </div>
          </div>
        </div>}
        {toolbarTab==='insert'&&<div className="notes-format-toolbar notes-ribbon-content">
          <button type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>imageInputRef.current?.click()}><ImageIcon size={16}/> Image</button>
          <div className="notes-ribbon-control notes-table-size">
            <label>Rows <input type="number" min={1} max={50} value={tableRows} onMouseDown={rememberEditorSelection} onChange={e=>setTableRows(Math.max(1,Math.min(50,Number(e.target.value)||1)))}/></label>
            <label>Columns <input type="number" min={1} max={50} value={tableColumns} onMouseDown={rememberEditorSelection} onChange={e=>setTableColumns(Math.max(1,Math.min(50,Number(e.target.value)||1)))}/></label>
          </div>
          <button type="button" onMouseDown={e=>e.preventDefault()} onClick={insertTable}><Table2 size={16}/> Insert {tableRows}×{tableColumns}</button>
          <span className="notes-ribbon-hint">Maximum 50×50</span>
          <button type="button" onMouseDown={e=>e.preventDefault()} onClick={insertLink}><Link2 size={16}/> Link</button>
          <button type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>insertHtml('<hr><p><br></p>')}><Minus size={16}/> Divider</button>
          <button type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>format('formatBlock','BLOCKQUOTE')}><Quote size={16}/> Quote</button>
          <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={e=>{void addImage(e.target.files?.[0]);e.currentTarget.value='';}}/>
        </div>}
        {toolbarTab==='layout'&&<div className="notes-format-toolbar notes-ribbon-content">
          <label className="notes-ribbon-control"><span>Line spacing</span><select value={lineSpacing} onMouseDown={rememberEditorSelection} onChange={e=>applyLineSpacing(e.target.value)}><option value="1.2">1.0</option><option value="1.5">1.5</option><option value="1.65">1.65</option><option value="2">2.0</option></select></label>
          <button type="button" className={pageView?'active':''} onClick={()=>setPageView(v=>!v)}><FileText size={16}/> {pageView?'Exit page view':'Page view'}</button>
          <span className="notes-ribbon-hint">Page view gives your notes a centred document-style writing area.</span>
        </div>}
        {toolbarTab==='review'&&<div className="notes-format-toolbar notes-ribbon-content notes-review-tools">
          <div className="notes-review-stat"><strong>{wordCount}</strong><span>Words</span></div>
          <div className="notes-review-stat"><strong>{characterCount}</strong><span>Characters</span></div>
          <div className="notes-review-stat"><strong>{paragraphCount}</strong><span>Paragraphs</span></div>
          <label className="notes-spellcheck-toggle"><input type="checkbox" checked={spellcheck} onChange={e=>setSpellcheck(e.target.checked)}/> Spellcheck</label>
          <button type="button" onClick={()=>setShowFind(v=>!v)}><SearchIcon size={15}/> Find and replace</button>
        </div>}
      </div>
      {showFind&&<div className="notes-find-panel">
        <div><SearchIcon size={14}/><input value={findText} onChange={e=>{setFindText(e.target.value);setFindMessage('');}} placeholder="Find in document..."/></div>
        <div><Replace size={14}/><input value={replaceText} onChange={e=>setReplaceText(e.target.value)} placeholder="Replace with..."/></div>
        <button type="button" className="btn btn-secondary" onClick={findNext}>Find next</button>
        <button type="button" className="btn btn-secondary" onClick={replaceCurrent}>Replace</button>
        <button type="button" className="btn btn-secondary" onClick={()=>{setShowFind(false);setFindMessage('');}} aria-label="Close find"><X size={14}/></button>
        {findMessage&&<span className="notes-find-message">{findMessage}</span>}
      </div>}
    </>}
    {preview?<div className="notes-preview-content" dangerouslySetInnerHTML={{__html:safeNoteHtml(draftHtmlRef.current)}}/>:
      <div ref={editorRef} contentEditable suppressContentEditableWarning className={'notes-content-editable '+(pageView?'notes-page-view':'')} style={{whiteSpace:'normal',lineHeight:lineSpacing}} spellCheck={spellcheck} onInput={e=>{draftHtmlRef.current=e.currentTarget.innerHTML;setDraftHtml(e.currentTarget.innerHTML);latestPayloadRef.current={...latestPayloadRef.current,content:safeNoteHtml(e.currentTarget.innerHTML)};}} onKeyUp={syncToolbarState} onMouseUp={syncToolbarState} onPaste={e=>{const item=Array.from(e.clipboardData.items).find(i=>i.type.startsWith('image/'));const file=item?.getAsFile();if(file){e.preventDefault();void addImage(file);}}}/>}
    {error&&<p role="alert" className="notes-editor-error">{error}</p>}
    <div className="notes-document-status"><span>{wordCount.toLocaleString()} words</span><span>{characterCount.toLocaleString()} characters</span><span>{characterCountNoSpaces.toLocaleString()} characters (no spaces)</span><span>{pageCount} {pageCount===1?'page':'pages'} approx.</span><span>{paragraphCount} {paragraphCount===1?'paragraph':'paragraphs'}</span></div>
    <div className="notes-editor-footer"><span className="notes-autosave-status" role="status">{autoSaveStatus==='saving'?'Saving…':autoSaveStatus==='saved'?'All changes saved':autoSaveStatus==='error'?'Autosave issue':'Autosave on'}</span><div><button className="btn btn-secondary" onClick={printNote} title="Print document"><Printer size={14}/> Print</button><button className="btn btn-secondary" onClick={exportHtml} title="Export as HTML"><Download size={14}/> Export</button><button className="btn btn-secondary" onClick={onCancel}>Close</button>{note&&<button className="btn btn-secondary" onClick={onDelete}><Trash2 size={14}/> Delete</button>}<button className="btn btn-primary" onClick={()=>void save()} disabled={saving||!title.trim()}><Save size={14}/>{saving?'Saving...':'Save note'}</button></div></div>
  </div>;
}


type PickerTopic = {
  id: string;
  subject_id: string;
  parent_id: string | null;
  name: string;
  position: number;
  children: PickerTopic[];
};

function TopicPicker({subjectId,topics,topicId,userId,onChange}:{
  subjectId:string;
  topics:PickerTopic[];
  topicId:string;
  userId:string;
  onChange:(id:string)=>void;
}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const [expandedIds,setExpandedIds]=useState<Set<string>>(()=>new Set());
  const [recentIds,setRecentIds]=useState<string[]>([]);
  const rootRef=useRef<HTMLDivElement>(null);
  const searchRef=useRef<HTMLInputElement>(null);
  const storageKey='studytrack-recent-note-topics:'+userId;

  const subjectTopics=useMemo(()=>topics.filter(t=>t.subject_id===subjectId),[topics,subjectId]);
  const topicMap=useMemo(()=>new Map(subjectTopics.map(t=>[t.id,t])),[subjectTopics]);
  const tree=useMemo(()=>{
    const build=(parentId:string|null):PickerTopic[]=>subjectTopics
      .filter(t=>t.parent_id===parentId)
      .sort((a,b)=>(a.position??0)-(b.position??0)||a.name.localeCompare(b.name))
      .map(t=>({...t,children:build(t.id)}));
    const roots=build(null);
    const rootIds=new Set(roots.map(t=>t.id));
    const orphans=subjectTopics.filter(t=>t.parent_id&&!topicMap.has(t.parent_id));
    return [...roots,...orphans.filter(t=>!rootIds.has(t.id)).map(t=>({...t,children:build(t.id)}))];
  },[subjectTopics,topicMap]);

  useEffect(()=>{
    try {
      const stored=JSON.parse(localStorage.getItem(storageKey)||'[]');
      if(Array.isArray(stored))setRecentIds(stored.filter((id):id is string=>typeof id==='string').slice(0,8));
    } catch { setRecentIds([]); }
  },[storageKey]);

  useEffect(()=>{
    if(!open)return;
    const onPointerDown=(event:MouseEvent)=>{if(!rootRef.current?.contains(event.target as Node))setOpen(false);};
    const onKeyDown=(event:KeyboardEvent)=>{if(event.key==='Escape'){setOpen(false);setQuery('');}};
    document.addEventListener('mousedown',onPointerDown);
    document.addEventListener('keydown',onKeyDown);
    searchRef.current?.focus();
    return()=>{document.removeEventListener('mousedown',onPointerDown);document.removeEventListener('keydown',onKeyDown);};
  },[open]);

  const filteredTree=useMemo(()=>{
    const q=query.trim().toLowerCase();
    if(!q)return tree;
    const filter=(nodes:PickerTopic[]):PickerTopic[]=>nodes.reduce<PickerTopic[]>((matches,node)=>{
      const children=filter(node.children);
      if(node.name.toLowerCase().includes(q))matches.push(node);
      else if(children.length)matches.push({...node,children});
      return matches;
    },[]);
    return filter(tree);
  },[tree,query]);

  const selectedTopic=topicMap.get(topicId);
  const selectedPath=useMemo(()=>{
    if(!selectedTopic)return '';
    const names=[selectedTopic.name];
    let parent=selectedTopic.parent_id;
    while(parent&&topicMap.has(parent)){
      const item=topicMap.get(parent)!;
      names.unshift(item.name);
      parent=item.parent_id;
    }
    return names.join(' / ');
  },[selectedTopic,topicMap]);

  const choose=(id:string)=>{
    onChange(id);
    if(id){
      const next=[id,...recentIds.filter(existing=>existing!==id)].slice(0,8);
      setRecentIds(next);
      try{localStorage.setItem(storageKey,JSON.stringify(next));}catch{/* Recent topics are a convenience only. */}
    }
    setOpen(false);
    setQuery('');
  };

  const toggle=(id:string)=>{
    setExpandedIds(previous=>{
      const next=new Set(previous);
      if(next.has(id))next.delete(id);else next.add(id);
      return next;
    });
  };

  const renderTree=(nodes:PickerTopic[],depth=0):ReactNode=>nodes.map(node=>{
    const hasChildren=node.children.length>0;
    const isExpanded=query.trim()?true:expandedIds.has(node.id);
    return <div key={node.id}>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="w-7 h-8 shrink-0 flex items-center justify-center rounded-md hover:surface-tertiary text-tertiary"
          style={{marginLeft:depth*15}}
          onClick={()=>hasChildren&&toggle(node.id)}
          aria-label={(isExpanded?'Collapse ':'Expand ')+node.name}
          disabled={!hasChildren}
        >
          {hasChildren?(isExpanded?<ChevronDown size={14}/>:<ChevronRight size={14}/>):<span className="w-1 h-1 rounded-full bg-current opacity-40"/>}
        </button>
        <button
          type="button"
          onClick={()=>choose(node.id)}
          className={'flex-1 min-w-0 flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors '+(topicId===node.id?'bg-brand-500/10 text-brand-600 dark:text-brand-300':'text-primary hover:surface-tertiary')}
        >
          <span className="truncate">{node.name}</span>
          {topicId===node.id&&<Check size={15} className="shrink-0"/>}
        </button>
      </div>
      {hasChildren&&isExpanded&&<div>{renderTree(node.children,depth+1)}</div>}
    </div>;
  });

  const recentTopics=recentIds.map(id=>topicMap.get(id)).filter((topic):topic is PickerTopic=>Boolean(topic));
  return <div className="relative min-w-0" ref={rootRef}>
    <button
      type="button"
      className="input w-full flex items-center justify-between gap-2 text-left"
      onClick={()=>setOpen(value=>!value)}
      aria-haspopup="dialog"
      aria-expanded={open}
    >
      <span className={'truncate '+(!selectedTopic?'text-tertiary':'text-primary')}>{selectedTopic?selectedPath:'No topic selected'}</span>
      <ChevronDown size={15} className="shrink-0 text-tertiary"/>
    </button>
    {open&&<div className="notes-topic-picker-popover absolute left-0 right-0 top-full z-[80] mt-2 overflow-hidden rounded-xl border border-app shadow-xl" role="dialog" aria-label="Select a topic">
      <div className="notes-topic-picker-search sticky top-0 z-10 border-b border-app p-2.5">
        <div className="flex items-center gap-2 rounded-lg border border-app px-3 py-2">
          <Search size={15} className="shrink-0 text-tertiary"/>
          <input ref={searchRef} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search topics and subtopics..." className="w-full min-w-0 bg-transparent text-sm text-primary outline-none placeholder:text-tertiary"/>
          {query&&<button type="button" onClick={()=>setQuery('')} className="text-tertiary hover:text-primary" aria-label="Clear search"><X size={14}/></button>}
        </div>
      </div>
      <div className="notes-topic-picker-list max-h-[340px] overflow-y-auto p-2">
        <button type="button" onClick={()=>choose('')} className={'w-full flex items-center justify-between rounded-lg px-3 py-2 text-sm text-left '+(!topicId?'bg-brand-500/10 text-brand-600 dark:text-brand-300':'text-secondary hover:surface-tertiary')}>
          <span>No topic</span>{!topicId&&<Check size={15}/>}
        </button>
        {!query.trim()&&recentTopics.length>0&&<div className="mt-2 mb-2">
          <div className="flex items-center gap-1.5 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-tertiary"><Clock size={12}/> Recently selected</div>
          {recentTopics.slice(0,5).map(topic=><button key={topic.id} type="button" onClick={()=>choose(topic.id)} className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-sm text-left text-secondary hover:surface-tertiary">
            <span className="truncate">{topic.name}</span>{topicId===topic.id&&<Check size={14}/>}
          </button>)}
        </div>}
        {filteredTree.length>0&&<div className="mt-2">
          <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-tertiary">{query.trim()?'Search results':'Topics and subtopics'}</div>
          {renderTree(filteredTree)}
        </div>}
        {query.trim()&&filteredTree.length===0&&<div className="px-3 py-8 text-center text-sm text-tertiary">No matching topics found.</div>}
        {!query.trim()&&subjectTopics.length===0&&<div className="px-3 py-8 text-center text-sm text-tertiary">No topics have been added to this subject yet.</div>}
      </div>
      <div className="notes-topic-picker-footer border-t border-app px-3 py-2 text-xs text-tertiary">{subjectTopics.length} topics and subtopics · Search by name</div>
    </div>}
  </div>;
}
