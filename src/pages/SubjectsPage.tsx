import { useState, useEffect, useRef } from 'react';
import { useUserData } from '@/hooks/useUserData';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { EmptyState, Spinner } from '@/components/ui/Common';
import { EDUCATION_LEVELS, SUBJECT_COLORS } from '@/lib/spacedRepetition';
import type { Subject, Topic } from '@/lib/supabase';
import {
  BookOpen, Plus, ChevronRight, ChevronDown, FolderPlus, Edit2, Trash2,
  Layers, AlertCircle
} from 'lucide-react';

export function SubjectsPage() {
  const data = useUserData();
  const { user } = useAuth();
  const [selectedSubject, setSelectedSubject] = useState<Subject | null>(null);
  const [expandedTopics, setExpandedTopics] = useState<Set<string>>(new Set());
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [showTopicModal, setShowTopicModal] = useState<{ parentId: string | null; editing?: Topic } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ type: 'subject' | 'topic'; id: string; name: string } | null>(null);

  // Expand existing parents once after the initial load. Do not re-expand
  // everything after each save/delete, because that overrides the user's choices.
  const initialExpansionDone = useRef(false);
  useEffect(() => {
    if (data.loading || initialExpansionDone.current) return;
    initialExpansionDone.current = true;
    const parentsWithChildren = data.topics
      .filter((topic) => topic.parent_id)
      .map((topic) => topic.parent_id as string);
    if (parentsWithChildren.length) setExpandedTopics(new Set(parentsWithChildren));
  }, [data.loading, data.topics]);

  if (data.loading) {
    return <div className="flex items-center justify-center py-20"><Spinner size={32} className="text-brand-500" /></div>;
  }

  const toggleExpand = (id: string) => {
    setExpandedTopics((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;

    if (target.type === 'subject') {
      const { error } = await supabase.from('subjects').delete().eq('id', target.id);
      if (error) {
        console.error('Failed to delete subject:', error);
        return;
      }
      // Update the visible tree immediately; refresh the remaining related data
      // in the background without replacing the page with a loading screen.
      data.setSubjects((previous) => previous.filter((subject) => subject.id !== target.id));
      data.setTopics((previous) => previous.filter((topic) => topic.subject_id !== target.id));
      if (selectedSubject?.id === target.id) setSelectedSubject(null);
    } else {
      const { error } = await supabase.from('topics').delete().eq('id', target.id);
      if (error) {
        console.error('Failed to delete topic or subtopic:', error);
        return;
      }
      const removedIds = new Set<string>([target.id]);
      let foundDescendant = true;
      while (foundDescendant) {
        foundDescendant = false;
        for (const topic of data.topics) {
          if (topic.parent_id && removedIds.has(topic.parent_id) && !removedIds.has(topic.id)) {
            removedIds.add(topic.id);
            foundDescendant = true;
          }
        }
      }
      data.setTopics((previous) => previous.filter((topic) => !removedIds.has(topic.id)));
      setExpandedTopics((previous) => {
        const next = new Set(previous);
        removedIds.forEach((id) => next.delete(id));
        return next;
      });
    }

    setDeleteTarget(null);
    void data.refresh();
  };

  const renderTopicTree = (topics: Topic[], level = 0) => {
    return topics.map((topic) => {
      const hasChildren = topic.children && topic.children.length > 0;
      const expanded = expandedTopics.has(topic.id);
      return (
        <div key={topic.id}>
          <div
            className="flex items-center gap-2 py-2 px-3 rounded-lg hover:surface-tertiary group transition-colors"
            style={{ marginLeft: level * 20 }}
          >
            <button
              onClick={() => hasChildren && toggleExpand(topic.id)}
              className="w-5 h-5 flex items-center justify-center text-tertiary shrink-0"
            >
              {hasChildren ? (expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />) : null}
            </button>
            <span className="text-sm text-primary flex-1 truncate">{topic.name}</span>
            {topic.teacher_name && <span className="text-xs text-tertiary shrink-0">· {topic.teacher_name}</span>}
            {topic.is_difficult && (
              <AlertCircle size={14} className="text-orange-500 shrink-0" />
            )}
            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <button
                onClick={() => setShowTopicModal({ parentId: topic.id })}
                className="btn-ghost btn !p-1"
                title="Add subtopic"
              >
                <FolderPlus size={14} />
              </button>
              <button
                onClick={() => setShowTopicModal({ parentId: topic.parent_id ?? null, editing: topic })}
                className="btn-ghost btn !p-1"
              >
                <Edit2 size={14} />
              </button>
              <button
                onClick={() => setDeleteTarget({ type: 'topic', id: topic.id, name: topic.name })}
                className="btn-ghost btn !p-1 text-red-500"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
          {hasChildren && expanded && renderTopicTree(topic.children!, level + 1)}
        </div>
      );
    });
  };

  return (
    <div className="p-4 lg:p-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-primary">Subjects</h1>
          <p className="text-secondary text-sm mt-1">Organise your subjects, topics and subtopics</p>
        </div>
        <button
          onClick={() => { setEditingSubject(null); setShowSubjectModal(true); }}
          className="btn btn-primary"
        >
          <Plus size={16} /> New subject
        </button>
      </div>

      {data.subjects.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<BookOpen size={48} />}
            title="No subjects yet"
            description="Create your first subject to start organising your studies."
            action={<button onClick={() => { setEditingSubject(null); setShowSubjectModal(true); }} className="btn btn-primary"><Plus size={16} /> Create subject</button>}
          />
        </div>
      ) : selectedSubject ? (
        <section className="space-y-5">
          <button type="button" onClick={() => setSelectedSubject(null)} className="btn btn-ghost !px-0 text-sm">
            <ChevronRight size={16} className="rotate-180" /> Back to subjects
          </button>
          <div className="card p-5 lg:p-7">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: `${selectedSubject.color}20`, color: selectedSubject.color }}>
                  <BookOpen size={23} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-widest text-tertiary font-semibold mb-1">Subject library</p>
                  <h2 className="text-2xl font-bold text-primary">{selectedSubject.name}</h2>
                  <p className="text-sm text-secondary mt-1">{[selectedSubject.qualification_level, selectedSubject.exam_board].filter(Boolean).join(' · ') || 'Organise your topics and revision'}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button onClick={() => { setEditingSubject(selectedSubject); setShowSubjectModal(true); }} className="btn btn-secondary"><Edit2 size={15} /> Edit subject</button>
                <button onClick={() => setShowTopicModal({ parentId: null })} className="btn btn-primary"><Plus size={15} /> Add topic</button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-6">
              <div className="rounded-xl p-3 bg-app-subtle" style={{ background: 'var(--bg-tertiary)' }}>
                <p className="text-xs text-tertiary">Topics</p>
                <p className="text-xl font-semibold text-primary">{data.topics.filter((t) => t.subject_id === selectedSubject.id).length}</p>
              </div>
              <div className="rounded-xl p-3" style={{ background: 'var(--bg-tertiary)' }}>
                <p className="text-xs text-tertiary">Study sessions</p>
                <p className="text-xl font-semibold text-primary">{data.studySessions.filter((s) => s.subject_id === selectedSubject.id).length}</p>
              </div>
              <div className="rounded-xl p-3" style={{ background: 'var(--bg-tertiary)' }}>
                <p className="text-xs text-tertiary">Exam board</p>
                <p className="text-sm font-semibold text-primary mt-1">{selectedSubject.exam_board || 'Not set'}</p>
              </div>
            </div>
          </div>
          <div className="card p-5 lg:p-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="font-semibold text-primary">Topics and folders</h3>
                <p className="text-sm text-secondary mt-1">Your subject content, organised into topics and subtopics.</p>
              </div>
              <button onClick={() => setShowTopicModal({ parentId: null })} className="btn btn-secondary text-sm sm:hidden"><Plus size={14} /> Add</button>
            </div>
            <div className="border-t border-app pt-3">
              {data.getTopicTree(selectedSubject.id).length === 0 ? (
                <EmptyState icon={<FolderPlus size={36} />} title="No topics yet" description="Add your first topic to start building your subject structure." action={<button onClick={() => setShowTopicModal({ parentId: null })} className="btn btn-secondary text-sm"><Plus size={14} /> Add topic</button>} />
              ) : renderTopicTree(data.getTopicTree(selectedSubject.id))}
            </div>
          </div>
        </section>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {data.subjects.map((subject) => {
            const topicCount = data.topics.filter((t) => t.subject_id === subject.id).length;
            const sessionCount = data.studySessions.filter((s) => s.subject_id === subject.id).length;
            return (
              <button
                type="button"
                key={subject.id}
                onClick={() => setSelectedSubject(subject)}
                className="card p-5 text-left flex flex-col min-h-52 group hover:border-brand-400 transition-colors"
              >
                <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-4" style={{ backgroundColor: `${subject.color}20`, color: subject.color }}>
                  <BookOpen size={20} />
                </div>
                <div className="flex items-start justify-between gap-3 w-full">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-primary truncate">{subject.name}</h3>
                    <p className="text-sm text-secondary mt-1">{[subject.qualification_level, subject.exam_board].filter(Boolean).join(' · ')}</p>
                  </div>
                  <ChevronRight size={18} className="text-tertiary shrink-0 mt-1 group-hover:translate-x-0.5 transition-transform" />
                </div>
                <div className="flex items-center gap-3 text-xs text-tertiary mt-auto pt-5">
                  <span>{topicCount} topics</span><span>·</span><span>{sessionCount} sessions</span>
                </div>
                <div className="h-1.5 rounded-full mt-3 overflow-hidden" style={{ background: 'var(--bg-tertiary)' }}>
                  <div className="h-full rounded-full" style={{ width: topicCount ? '100%' : '0%', backgroundColor: subject.color }} />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {showSubjectModal && (
        <SubjectModal
          subject={editingSubject}
          onClose={() => setShowSubjectModal(false)}
          userId={user!.id}
          position={data.subjects.length}
          onSaved={() => { setShowSubjectModal(false); data.refresh(); }}
        />
      )}

      {showTopicModal && selectedSubject && (
        <TopicModal
          topic={showTopicModal.editing ?? null}
          subjectId={selectedSubject.id}
          parentId={showTopicModal.parentId}
          position={showTopicModal.editing ? showTopicModal.editing.position : (data.topics.filter(t => t.parent_id === showTopicModal.parentId && t.subject_id === selectedSubject.id).length)}
          teacherNames={selectedSubject.teacher_names ?? []}
          onClose={() => setShowTopicModal(null)}
          onSaved={() => { setShowTopicModal(null); data.refresh(); }}
        />
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title={`Delete ${deleteTarget?.type ?? ''}`}
        message={`Are you sure you want to delete "${deleteTarget?.name}"? This will also delete all related data.`}
        confirmLabel="Delete"
      />
    </div>
  );
}

function SubjectModal({ subject, onClose, userId, position, onSaved }: {
  subject: Subject | null;
  onClose: () => void;
  userId: string;
  position: number;
  onSaved: () => void;
}) {
  const [name, setName] = useState(subject?.name ?? '');
  const [color, setColor] = useState(subject?.color ?? SUBJECT_COLORS[0]);
  const [examBoard, setExamBoard] = useState(subject?.exam_board ?? '');
  const [qualificationLevel, setQualificationLevel] = useState(subject?.qualification_level ?? '');
  const [teacherNames, setTeacherNames] = useState((subject?.teacher_names ?? []).join(', '));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const handleSave = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const payload = {
        name: name.trim(), color, exam_board: examBoard || null,
        qualification_level: qualificationLevel || null,
        teacher_names: teacherNames.split(',').map((v) => v.trim()).filter(Boolean),
      };
      const result = subject
        ? await supabase.from('subjects').update(payload).eq('id', subject.id).select('id').maybeSingle()
        : await supabase.from('subjects').insert({ ...payload, user_id: userId, position }).select('id').single();
      if (result.error) throw result.error;
      if (!result.data?.id) throw new Error('No subject was updated. Please refresh the page and try again.');
      onSaved();
    } catch (error) {
      console.error('Failed to save subject:', error);
      const details = error && typeof error === 'object' ? error as { message?: string; details?: string; hint?: string; code?: string } : null;
      setSaveError([details?.message, details?.details, details?.hint, details?.code ? `Code: ${details.code}` : ''].filter(Boolean).join(' · ') || (error instanceof Error ? error.message : String(error) || 'Could not save this subject.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={subject ? 'Edit subject' : 'New subject'}>
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-secondary mb-1.5">Subject name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Biology" autoFocus />
        </div>
        <div>
          <label className="block text-sm font-medium text-secondary mb-2">Colour</label>
          <div className="flex flex-wrap gap-2">
            {SUBJECT_COLORS.map((c) => (
              <button key={c} type="button" onClick={() => setColor(c)}
                className={`w-8 h-8 rounded-lg transition-all ${color === c ? 'ring-2 ring-offset-2 ring-brand-500 scale-110' : ''}`}
                style={{ backgroundColor: c }} />
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-secondary mb-1.5">Exam board</label>
            <input className="input" value={examBoard} onChange={(e) => setExamBoard(e.target.value)} placeholder="e.g. AQA" />
          </div>
          <div>
            <label className="block text-sm font-medium text-secondary mb-1.5">Qualification</label>
            <select className="input" value={qualificationLevel} onChange={(e) => setQualificationLevel(e.target.value)}>
              <option value="">Select qualification...</option>
              {qualificationLevel && !EDUCATION_LEVELS.includes(qualificationLevel) && <option value={qualificationLevel}>{qualificationLevel}</option>}
              {EDUCATION_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-sm font-medium text-secondary mb-1.5">Teachers (optional)</label>
          <input className="input" value={teacherNames} onChange={(e) => setTeacherNames(e.target.value)} placeholder="e.g. Mrs Smith, Mr Jones" />
          <p className="text-xs text-tertiary mt-1">Separate multiple teachers with commas.</p>
        </div>
        {saveError && <p role="alert" className="text-sm text-red-500">{saveError}</p>}
        <div className="flex gap-3 justify-end pt-2">
          <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button type="button" onClick={handleSave} disabled={saving || !name.trim()} className="btn btn-primary disabled:opacity-50">
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function TopicModal({ topic, subjectId, parentId, position, teacherNames, onClose, onSaved }: {
  topic: Topic | null;
  subjectId: string;
  parentId: string | null;
  position: number;
  teacherNames: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(topic?.name ?? '');
  const [description, setDescription] = useState(topic?.description ?? '');
  const [isDifficult, setIsDifficult] = useState(topic?.is_difficult ?? false);
  const [teacherName, setTeacherName] = useState(topic?.teacher_name ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const handleSave = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const payload = {
        name: name.trim(), description: description || null,
        is_difficult: isDifficult, teacher_name: teacherName || null,
      };
      const result = topic
        ? await supabase.from('topics').update(payload).eq('id', topic.id).select('id').maybeSingle()
        : await supabase.from('topics').insert({ ...payload, subject_id: subjectId, parent_id: parentId, position }).select('id').single();
      if (result.error) throw result.error;
      if (!result.data?.id) throw new Error('No topic was updated. Please refresh the page and try again.');
      onSaved();
    } catch (error) {
      console.error('Failed to save topic or subtopic:', error);
      const details = error && typeof error === 'object' ? error as { message?: string; details?: string; hint?: string; code?: string } : null;
      setSaveError([details?.message, details?.details, details?.hint, details?.code ? `Code: ${details.code}` : ''].filter(Boolean).join(' · ') || (error instanceof Error ? error.message : String(error) || 'Could not save this topic.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={topic ? 'Edit topic' : parentId ? 'New subtopic' : 'New topic'} size="sm">
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-secondary mb-1.5">{parentId ? 'Subtopic' : 'Topic'} name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cell structure" autoFocus />
        </div>
        <div>
          <label className="block text-sm font-medium text-secondary mb-1.5">Description (optional)</label>
          <textarea className="input min-h-[80px]" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Brief description of what this covers" />
        </div>
        <div>
          <label className="block text-sm font-medium text-secondary mb-1.5">Teacher (optional)</label>
          {teacherNames.length > 0 ? (
            <select className="input" value={teacherName} onChange={(e) => setTeacherName(e.target.value)}>
              <option value="">No teacher selected</option>
              {teacherNames.map((teacher) => <option key={teacher} value={teacher}>{teacher}</option>)}
            </select>
          ) : (
            <input className="input" value={teacherName} onChange={(e) => setTeacherName(e.target.value)} placeholder="Enter teacher name (optional)" />
          )}
        </div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={isDifficult} onChange={(e) => setIsDifficult(e.target.checked)} className="rounded accent-brand-500" />
          <span className="text-sm text-secondary">Mark as difficult (revision will be scheduled sooner)</span>
        </label>
        {saveError && <p role="alert" className="text-sm text-red-500">{saveError}</p>}
        <div className="flex gap-3 justify-end pt-2">
          <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button type="button" onClick={handleSave} disabled={saving || !name.trim()} className="btn btn-primary disabled:opacity-50">
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
