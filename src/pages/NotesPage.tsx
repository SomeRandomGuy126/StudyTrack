import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useUserData } from '@/hooks/useUserData';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { EmptyState } from '@/components/ui/Common';
import { formatShortDate } from '@/lib/spacedRepetition';
import type { Note } from '@/lib/supabase';

function safeNoteHtml(value: string) {
  if (!value) return '';
  const looksLikeHtml = /<\/?(h[1-3]|p|div|ul|ol|li|strong|b|em|i|u|br|span|font|img)\b/i.test(value);
  const escaped = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const source = looksLikeHtml ? value : escaped.replace(/\r?\n/g, '<br>');
  const doc = new DOMParser().parseFromString('<div>' + source + '</div>', 'text/html');
  const allowed = new Set(['H1','H2','H3','P','DIV','UL','OL','LI','STRONG','B','EM','I','U','BR','SPAN','FONT']);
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
    return '<' + el.tagName.toLowerCase() + '>' + inner + '</' + el.tagName.toLowerCase() + '>';
  }).join('');
  return clean(doc.body.firstElementChild ?? doc.body).replace(/(?:<p><br><\/p>)+/g, '');
}

import {
  StickyNote, Plus, Trash2, Search, Pin, Bold, Italic, Underline,
  List as ListIcon, Heading, Image as ImageIcon, Eye, Save, X, Maximize2, Minimize2, Folder,
  ChevronDown, ChevronRight, Check, Clock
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

  const newNote = () => { setSelected(null); setInitialTitle(''); setCreating(true); setPreview(false); };
  const quickNote = () => { const stamp=new Date().toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}); setSelected(null); setInitialTitle('Quick note · '+stamp); setCreating(true); setPreview(false); };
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
            noteGroups.map(group=><details key={group.id} className="notes-folder" open>
              <summary><Folder size={14}/><strong>{group.name}</strong><span>{group.topicGroups.reduce((total,topic)=>total+topic.notes.length,0)+group.unassigned.length}</span></summary>
              <div className="notes-folder-content">
                {group.topicGroups.map(topic=><details key={topic.id} className="notes-topic-folder" open>
                  <summary><Folder size={13}/><span>{topic.name}</span><span>{topic.notes.length}</span></summary>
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
        {selected || creating ? <NoteEditor key={selected?.id??(initialTitle||'new')} note={selected} initialTitle={initialTitle} subjects={data.subjects} topics={data.topics} userId={user?.id??''} preview={preview} onPreview={()=>setPreview(v=>!v)} onSave={saveNote} onAutoSave={autoSaveNote} onCancel={()=>{setSelected(null);setCreating(false);setPreview(false);}} onDelete={()=>selected&&setDeleteId(selected.id)}/> :
          <div className="notes-editor-empty"><StickyNote size={34}/><h2>Select a note</h2><p>Choose a note from the left, or create a new one.</p><button className="btn btn-primary" onClick={newNote}><Plus size={16}/> New note</button></div>}
      </main>
    </div>
    {deleteId&&<div className="notes-confirm-backdrop"><div className="notes-confirm"><h3>Delete note?</h3><p>This note will be permanently deleted.</p><div><button className="btn btn-secondary" onClick={()=>setDeleteId(null)}>Cancel</button><button className="btn btn-danger" onClick={()=>void removeNote()}>Delete note</button></div></div></div>}
  </div>;
}

const highlightColors = ['#fff2a8','#ffd6a5','#ffcad4','#e4c1f9','#cddafd','#bde0fe','#caffbf','#d8f3dc'];
function NoteEditor({note,initialTitle,subjects,topics,userId,preview,onPreview,onSave,onAutoSave,onCancel,onDelete}:{
  note:Note|null;initialTitle:string;subjects:any[];topics:any[];userId:string;preview:boolean;onPreview:()=>void;onSave:(p:{title:string;content:string;subject_id:string|null;topic_id:string|null},id?:string)=>Promise<Note>;onAutoSave:(p:{title:string;content:string;subject_id:string|null;topic_id:string|null},id?:string)=>Promise<Note>;onCancel:()=>void;onDelete:()=>void;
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
  const subjectTopics=topics.filter(t=>t.subject_id===subjectId);
  const [expanded,setExpanded]=useState(false);
  const savedNoteIdRef=useRef<string|null>(note?.id??null);
  const latestPayloadRef=useRef({title:title.trim()||'Untitled note',content:safeNoteHtml(draftHtml),subject_id:subjectId||null,topic_id:topicId||null});
  const saveQueueRef=useRef<Promise<void>>(Promise.resolve());
  const signatureRef=useRef('');
  const draftKey='studytrack-note-draft:'+userId+':'+(note?.id??('new-'+initialTitle));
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
  const format=(cmd:string,val?:string)=>{editorRef.current?.focus();document.execCommand(cmd,false,val);};
  const ensureSavedForImage=async()=>{if(savedNoteId)return savedNoteId;if(!userId)throw new Error('Sign in before adding images.');const payload={user_id:userId,title:title.trim()||'Untitled note',content:safeNoteHtml(editorRef.current?.innerHTML??draftHtmlRef.current),subject_id:subjectId||null,topic_id:topicId||null};const {data:created,error:createError}=await supabase.from('notes').insert(payload).select('id').single();if(createError||!created)throw createError??new Error('Could not prepare the note for its image.');setSavedNoteId(created.id);savedNoteIdRef.current=created.id;return created.id;};
  const addImage=async(file?:File)=>{if(!file)return;if(!['image/png','image/jpeg','image/gif','image/webp'].includes(file.type)||file.size>5*1024*1024){setError('Choose a PNG, JPG, GIF or WebP image smaller than 5 MB.');return;}try{setError('');const id=await ensureSavedForImage();const ext=file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g,'')||'png';const path=userId+'/'+id+'/'+crypto.randomUUID()+'.'+ext;const {error:uploadError}=await supabase.storage.from('note-images').upload(path,file,{upsert:false,contentType:file.type});if(uploadError)throw uploadError;const {data:signed,error:signedError}=await supabase.storage.from('note-images').createSignedUrl(path,3600);if(signedError||!signed?.signedUrl)throw signedError??new Error('Could not create image preview URL.');const img=document.createElement('img');img.src=signed.signedUrl;img.alt=file.name;img.dataset.noteImage=path;img.style.maxWidth='100%';img.style.height='auto';editorRef.current?.focus();const sel=window.getSelection();if(sel?.rangeCount&&editorRef.current?.contains(sel.anchorNode)){const range=sel.getRangeAt(0);range.deleteContents();range.insertNode(img);range.setStartAfter(img);range.collapse(true);sel.removeAllRanges();sel.addRange(range);}else editorRef.current?.appendChild(img);draftHtmlRef.current=editorRef.current?.innerHTML??draftHtmlRef.current;setDraftHtml(draftHtmlRef.current);}catch(e){setError('Image upload failed: '+(e instanceof Error?e.message:'Please try again.'));}};
  const save=async()=>{if(!title.trim()){setError('Please add a title first.');return;}setSaving(true);setError('');try{const content=safeNoteHtml(editorRef.current?.innerHTML??draftHtmlRef.current);await onSave({title:title.trim(),content,subject_id:subjectId||null,topic_id:topicId||null},savedNoteId??note?.id??undefined);}catch(e){setError('Could not save note: '+(e instanceof Error?e.message:'Please try again.'));}finally{setSaving(false);}};
  return <div className={'notes-editor '+(expanded?'notes-editor-expanded':'')}>
    <div className="notes-editor-top"><span className="notes-autosave-status" role="status">{autoSaveStatus==='saving'?'Saving…':autoSaveStatus==='saved'?'All changes saved':autoSaveStatus==='error'?'Autosave issue':'Autosave on'}</span><input className="notes-title-input" placeholder="Note title" value={title} onChange={e=>{setTitle(e.target.value);latestPayloadRef.current={...latestPayloadRef.current,title:e.target.value.trim()||'Untitled note'};}}/><div className="notes-editor-top-actions"><button className="btn btn-secondary" onClick={()=>setExpanded(v=>!v)} title={expanded?'Minimise editor':'Open full-screen editor'}>{expanded?<Minimize2 size={15}/>:<Maximize2 size={15}/>}<span>{expanded?'Minimise':'Expand'}</span></button><button className="btn btn-secondary" onClick={onPreview}><Eye size={15}/>{preview?'Edit':'Preview'}</button><button className="btn btn-primary" onClick={()=>void save()} disabled={saving||!title.trim()}><Save size={15}/>{saving?'Saving...':'Save'}</button></div></div>
    <div className="notes-link-selects"><select className="input" value={subjectId} onChange={e=>{setSubjectId(e.target.value);setTopicId('');latestPayloadRef.current={...latestPayloadRef.current,subject_id:e.target.value||null,topic_id:null};}}><option value="">No subject</option>{subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><TopicPicker
      subjectId={subjectId}
      topics={topics}
      topicId={topicId}
      userId={userId}
      onChange={id=>{setTopicId(id);latestPayloadRef.current={...latestPayloadRef.current,topic_id:id||null};}}
    /></div>
    {!preview&&<div className="notes-format-toolbar">
      <button title="Heading" onMouseDown={e=>e.preventDefault()} onClick={()=>format('formatBlock','H2')}><Heading size={15}/></button>
      <button title="Bold" onMouseDown={e=>e.preventDefault()} onClick={()=>format('bold')}><Bold size={15}/></button>
      <button title="Italic" onMouseDown={e=>e.preventDefault()} onClick={()=>format('italic')}><Italic size={15}/></button>
      <button title="Underline" onMouseDown={e=>e.preventDefault()} onClick={()=>format('underline')}><Underline size={15}/></button>
      <select aria-label="Font family" title="Font family" defaultValue="Arial" onMouseDown={e=>e.preventDefault()} onChange={e=>format('fontName',e.target.value)}><option value="Arial">Arial</option><option value="Georgia">Georgia</option><option value="Times New Roman">Times</option><option value="Verdana">Verdana</option><option value="Courier New">Courier</option></select>
      <select aria-label="Text size" title="Text size" defaultValue="3" onMouseDown={e=>e.preventDefault()} onChange={e=>format('fontSize',e.target.value)}><option value="2">Small</option><option value="3">Normal</option><option value="4">Large</option><option value="5">Larger</option><option value="6">Extra large</option></select>
      <span className="notes-toolbar-divider"/>
      <div className="notes-highlight-colors" title="Highlight colour">{highlightColors.map(c=><button key={c} style={{background:c}} aria-label={'Highlight '+c} onMouseDown={e=>e.preventDefault()} onClick={()=>format('hiliteColor',c)}/>)}</div>
      <button title="Text colour" className="notes-color-button">A <input aria-label="Text colour" type="color" onMouseDown={e=>e.preventDefault()} onChange={e=>format('foreColor',e.target.value)}/></button>
      <span className="notes-toolbar-divider"/>
      <button title="Bulleted list" onMouseDown={e=>e.preventDefault()} onClick={()=>format('insertUnorderedList')}><ListIcon size={15}/></button>
      <button title="Numbered list" onMouseDown={e=>e.preventDefault()} onClick={()=>format('insertOrderedList')}>1.</button>
      <button title="Insert image" onMouseDown={e=>e.preventDefault()} onClick={()=>imageInputRef.current?.click()}><ImageIcon size={15}/></button>
      <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={e=>{void addImage(e.target.files?.[0]);e.currentTarget.value='';}}/>
      <span className="notes-toolbar-spacer"/>
      <button title="Undo" onMouseDown={e=>e.preventDefault()} onClick={()=>format('undo')}>↶</button><button title="Redo" onMouseDown={e=>e.preventDefault()} onClick={()=>format('redo')}>↷</button>
    </div>}
    {preview?<div className="notes-preview-content" dangerouslySetInnerHTML={{__html:safeNoteHtml(draftHtmlRef.current)}}/>:
      <div ref={editorRef} contentEditable suppressContentEditableWarning className="notes-content-editable" style={{whiteSpace:'normal'}} onInput={e=>{draftHtmlRef.current=e.currentTarget.innerHTML;setDraftHtml(e.currentTarget.innerHTML);latestPayloadRef.current={...latestPayloadRef.current,content:safeNoteHtml(e.currentTarget.innerHTML)};}} onPaste={e=>{const item=Array.from(e.clipboardData.items).find(i=>i.type.startsWith('image/'));const file=item?.getAsFile();if(file){e.preventDefault();void addImage(file);}}}/>}
    {error&&<p role="alert" className="notes-editor-error">{error}</p>}
    <div className="notes-editor-footer"><span>Markdown supported</span><div><button className="btn btn-secondary" onClick={onCancel}>Close</button>{note&&<button className="btn btn-secondary" onClick={onDelete}><Trash2 size={14}/> Delete</button>}<button className="btn btn-primary" onClick={()=>void save()} disabled={saving||!title.trim()}><Save size={14}/>{saving?'Saving...':'Save note'}</button></div></div>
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

  const renderTree=(nodes:PickerTopic[],depth=0):React.ReactNode=>nodes.map(node=>{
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
    {open&&<div className="absolute left-0 right-0 top-full z-[80] mt-2 overflow-hidden rounded-xl border border-app bg-app shadow-xl" role="dialog" aria-label="Select a topic">
      <div className="sticky top-0 z-10 border-b border-app p-2.5 bg-app">
        <div className="flex items-center gap-2 rounded-lg border border-app px-3 py-2">
          <Search size={15} className="shrink-0 text-tertiary"/>
          <input ref={searchRef} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search topics and subtopics..." className="w-full min-w-0 bg-transparent text-sm text-primary outline-none placeholder:text-tertiary"/>
          {query&&<button type="button" onClick={()=>setQuery('')} className="text-tertiary hover:text-primary" aria-label="Clear search"><X size={14}/></button>}
        </div>
      </div>
      <div className="max-h-[340px] overflow-y-auto p-2">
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
      <div className="border-t border-app px-3 py-2 text-xs text-tertiary bg-app-subtle">{subjectTopics.length} topics and subtopics · Search by name</div>
    </div>}
  </div>;
}
