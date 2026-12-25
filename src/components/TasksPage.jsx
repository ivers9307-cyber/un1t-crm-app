'use client'

// TASKS.1 — Tasks tab (lightweight PM tool).
//
// Two views:
//   - List: vertical list, ordered by due date, grouped by status
//   - Board (default): kanban columns by status (todo, in_progress,
//     done, cancelled). Drag-drop between columns updates the row.
//
// Filters (apply in both views): assignee, project, priority.
// Free-text project tags are auto-discovered from existing rows.
//
// Source-of-truth: activities table, kind='task'. C148 ACTWRITEGATEWEB.1:
// the writes post to service-role routes judged on the WEB rule at the
// task's studio (POST /api/activities/tasks, POST
// /api/activities/tasks/[id]/status). They used to go through the browser
// client, where RLS judged the PHONE Tasks / Pipeline keys and refused
// people who hold web Tasks without them. /api/tasks is the API-key surface.

import { useState, useMemo, useCallback } from 'react'
import { todayStrIn, resolveZone } from '@shared/zoned-time'
import { postActivityWrite } from '@/lib/activity-write-gate'
import Link from 'next/link'
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors,
  closestCenter,
} from '@dnd-kit/core'
import {
  SortableContext, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Plus, LayoutList, LayoutGrid, X, User, AlertCircle, ListChecks,
  Circle, CircleDashed, CheckCircle2, MinusCircle,
} from 'lucide-react'
import { Button, EmptyState, Field, Modal, PageHeader, Tag, ToastProvider, useToast } from '@/components/ui'
import { INPUT, chipClasses } from './field-classes'

const STATUSES = [
  { key: 'todo',        label: 'To do',       Icon: CircleDashed },
  { key: 'in_progress', label: 'In progress', Icon: Circle },
  { key: 'done',        label: 'Done',        Icon: CheckCircle2 },
  { key: 'cancelled',   label: 'Cancelled',   Icon: MinusCircle },
]

// C146 — with no sensors a card cannot be picked up, so a read-only board
// offers no drag at all (module-level so the reference is stable).
const NO_SENSORS = []

const PRIORITIES = [
  { key: 'urgent', label: 'Urgent', tone: 'rose' },
  { key: 'high',   label: 'High',   tone: 'apricot' },
  { key: 'medium', label: 'Medium', tone: 'neutral' },
  { key: 'low',    label: 'Low',    tone: 'neutral' },
]

// C146 TASKSNEEDCONTACTS.1 / C148 — `canWrite` is the page's
// canWriteActivitiesAt at this studio (src/lib/activity-write-gate.js): web
// Tasks AND Contacts here, the rule the write routes apply. Without it the
// page shows the list but offers no write. Defaults false: fail closed.
// TZ.11a — `timezone`: the studio's (the page passes user.activeLocation.timezone);
// a task is overdue once its due date is before the STUDIO's today.
export default function TasksPage(props) {
  return <ToastProvider><TasksScreen {...props} /></ToastProvider>
}

function TasksScreen({ initialTasks, locationId, profiles, projectsSeed, canWrite = false, timezone = null }) {
  const zone = resolveZone(timezone)
  const toast = useToast()
  const [tasks, setTasks] = useState(initialTasks || [])
  const [view, setView] = useState('board')   // 'board' | 'list'
  const [createOpen, setCreateOpen] = useState(false)
  const [filter, setFilter] = useState({ assignee: 'any', project: 'any', priority: 'any' })
  const [activeDragId, setActiveDragId] = useState(null)

  // Recompute the project pick-list from the current tasks set
  // (operator-created tags surface as filter options + autocomplete).
  const projects = useMemo(() => {
    const set = new Set(projectsSeed || [])
    for (const t of tasks) {
      if (t.project) set.add(t.project)
    }
    return Array.from(set).sort()
  }, [tasks, projectsSeed])

  // Apply filters.
  const visibleTasks = useMemo(() => {
    return tasks.filter(t => {
      if (filter.assignee !== 'any') {
        if (filter.assignee === 'unassigned' && t.assignee_id) return false
        if (filter.assignee !== 'unassigned' && t.assignee_id !== filter.assignee) return false
      }
      if (filter.project !== 'any') {
        if (filter.project === 'no_project' && t.project) return false
        if (filter.project !== 'no_project' && t.project !== filter.project) return false
      }
      if (filter.priority !== 'any' && t.priority !== filter.priority) return false
      return true
    })
  }, [tasks, filter])

  const byStatus = useMemo(() => {
    const m = { todo: [], in_progress: [], done: [], cancelled: [] }
    for (const t of visibleTasks) {
      const s = t.status || 'todo'
      if (m[s]) m[s].push(t)
    }
    return m
  }, [visibleTasks])

  const updateStatus = useCallback(async (taskId, newStatus) => {
    if (!canWrite) return
    const before = tasks.find(t => t.id === taskId)
    // Optimistic update — UI changes immediately, DB call follows.
    setTasks(prev => prev.map(t => t.id === taskId ? { ...t, status: newStatus, done: newStatus === 'done' } : t))
    // A refusal, a zero-row write (the route's 404) or a network error is
    // never a silent success: the board puts the card back and says why.
    const outcome = await postActivityWrite(`/api/activities/tasks/${taskId}/status`, { status: newStatus })
    if (!outcome.ok) {
      // Roll back to what was on screen before the optimistic move.
      if (before) setTasks(prev => prev.map(t => t.id === taskId ? before : t))
      toast.error(outcome.message)
    }
  }, [canWrite, tasks, toast])

  const addTask = useCallback(async (payload) => {
    if (!canWrite) throw new Error('Tasks are read-only for you at this studio.')
    // kind / status / source are the route's to set.
    const outcome = await postActivityWrite('/api/activities/tasks', { ...payload, location_id: locationId })
    if (!outcome.ok) throw new Error(outcome.message)
    setTasks(prev => [outcome.data, ...prev])
    return outcome.data
  }, [locationId, canWrite])

  // Drag-drop handlers — only used in board view.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  function onDragStart(e) { setActiveDragId(e.active.id) }
  function onDragEnd(e) {
    setActiveDragId(null)
    if (!canWrite) return
    const { active, over } = e
    if (!over) return
    const taskId = active.id
    // over.id is either a task id (within same column) or a column id
    // when dropped on an empty area of a column. We only care about
    // cross-column moves, so resolve to a status.
    const dropTarget = over.id
    const targetStatus = STATUSES.find(s => s.key === dropTarget)?.key
      || tasks.find(t => t.id === dropTarget)?.status
    if (!targetStatus) return
    const current = tasks.find(t => t.id === taskId)
    if (!current || current.status === targetStatus) return
    updateStatus(taskId, targetStatus)
  }

  return (
    <div className="px-4 py-5 md:px-8">
      <PageHeader
        title="Tasks"
        context="Manual follow-ups, calls, reminders, and project work."
        action={canWrite && <Button icon={Plus} onClick={() => setCreateOpen(true)}>New task</Button>}
      />
      {!canWrite && (
        <p className="mb-4 rounded-lg bg-un1t-surface px-3 py-2 text-sm text-un1t-subtle">
          Read-only here: tasks need Contacts access at this studio.
        </p>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <FiltersBar filter={filter} setFilter={setFilter} profiles={profiles} projects={projects} />
        <ViewSwitcher value={view} onChange={setView} />
      </div>

      {view === 'board' ? (
        <DndContext id="tasks-board" sensors={canWrite ? sensors : NO_SENSORS} collisionDetection={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd}>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {STATUSES.map(col => (
              <Column key={col.key} status={col} tasks={byStatus[col.key]} zone={zone} />
            ))}
          </div>
          <DragOverlay>
            {activeDragId && (() => {
              const t = tasks.find(x => x.id === activeDragId)
              return t ? <TaskCard task={t} dragging zone={zone} /> : null
            })()}
          </DragOverlay>
        </DndContext>
      ) : (
        <div className="space-y-6">
          {STATUSES.map(col => byStatus[col.key].length > 0 && (
            <section key={col.key}>
              <h2 className="mb-1 flex items-center gap-2 font-semibold text-un1t-text">
                {col.label} <span className="text-sm font-normal text-un1t-subtle">{byStatus[col.key].length}</span>
              </h2>
              <div className="divide-y divide-un1t-border border-y border-un1t-border">
                {byStatus[col.key].map(t => <TaskListRow key={t.id} task={t} zone={zone} onStatus={canWrite ? updateStatus : null} />)}
              </div>
            </section>
          ))}
          {visibleTasks.length === 0 && (
            <EmptyState
              icon={<ListChecks size={28} aria-hidden="true" />}
              title="No tasks match these filters."
              description={canWrite ? 'Click New task to add one.' : undefined}
            />
          )}
        </div>
      )}

      {createOpen && canWrite && (
        <NewTaskModal
          onClose={() => setCreateOpen(false)}
          onCreate={addTask}
          profiles={profiles}
          projects={projects}
        />
      )}
    </div>
  )
}

// ── Sub-components ──────────────────────────────────────────────

function ViewSwitcher({ value, onChange }) {
  return (
    <div className="flex gap-1.5" role="group" aria-label="How to show tasks">
      {[
        { key: 'board', Icon: LayoutGrid, label: 'Board' },
        { key: 'list',  Icon: LayoutList, label: 'List' },
      ].map(({ key, Icon, label }) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} className={chipClasses(value === key)}>
          <Icon size={16} aria-hidden="true" /> {label}
        </button>
      ))}
    </div>
  )
}

function FiltersBar({ filter, setFilter, profiles, projects }) {
  return (
    <div className="flex w-full flex-wrap items-center gap-2 md:w-auto">
      <SelectFilter
        label="Assignee"
        value={filter.assignee}
        onChange={v => setFilter(f => ({ ...f, assignee: v }))}
        options={[
          { value: 'any', label: 'Anyone' },
          { value: 'unassigned', label: 'Unassigned' },
          ...(profiles || []).map(p => ({ value: p.id, label: p.full_name || p.email || p.id.slice(0, 8) })),
        ]}
      />
      <SelectFilter
        label="Project"
        value={filter.project}
        onChange={v => setFilter(f => ({ ...f, project: v }))}
        options={[
          { value: 'any', label: 'Any project' },
          { value: 'no_project', label: 'No project' },
          ...projects.map(p => ({ value: p, label: p })),
        ]}
      />
      <SelectFilter
        label="Priority"
        value={filter.priority}
        onChange={v => setFilter(f => ({ ...f, priority: v }))}
        options={[
          { value: 'any', label: 'Any priority' },
          ...PRIORITIES.map(p => ({ value: p.key, label: p.label })),
        ]}
      />
      {(filter.assignee !== 'any' || filter.project !== 'any' || filter.priority !== 'any') && (
        <Button variant="ghost" size="sm" icon={X} onClick={() => setFilter({ assignee: 'any', project: 'any', priority: 'any' })}>
          Clear
        </Button>
      )}
    </div>
  )
}

function SelectFilter({ label, value, onChange, options }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={e => onChange(e.target.value)}
      className={`${INPUT} min-w-0 max-w-full flex-1 md:flex-none`}
    >
      {options.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
    </select>
  )
}

function Column({ status, tasks, zone }) {
  const { setNodeRef, isOver } = useDroppableColumn(status.key)
  return (
    <section
      ref={setNodeRef}
      className={`flex min-h-[96px] min-w-0 flex-col rounded-2xl bg-un1t-surface p-2.5 md:min-h-[260px] ${isOver ? 'ring-2 ring-un1t-accent' : ''}`}
    >
      <div className="mb-2 flex items-center justify-between gap-2 px-1.5 py-1">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-un1t-text">
          <status.Icon size={16} className="text-un1t-subtle" aria-hidden="true" /> {status.label}
        </h2>
        <span className="text-sm tabular-nums text-un1t-subtle">{tasks.length}</span>
      </div>
      <SortableContext items={tasks.map(t => t.id)} strategy={verticalListSortingStrategy}>
        <div className="flex-1 space-y-2">
          {tasks.map(t => <SortableTaskCard key={t.id} task={t} zone={zone} />)}
        </div>
      </SortableContext>
    </section>
  )
}

// useDroppable from @dnd-kit/core, but inlined to keep the import
// list small. (Re-exported via the same module.)
import { useDroppable } from '@dnd-kit/core'
function useDroppableColumn(id) { return useDroppable({ id }) }

function SortableTaskCard({ task, zone }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  }
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      <TaskCard task={task} zone={zone} />
    </div>
  )
}

// Project, priority, due date, person and who has it: the same facts on a card
// and on a list row.
function TaskFacts({ task, zone }) {
  const isOverdue = task.due_date && task.status !== 'done' && task.status !== 'cancelled' && task.due_date < todayStrIn(zone)
  const priority = PRIORITIES.find(p => p.key === task.priority)
  const due = task.due_date && `${task.due_date}${task.due_time ? ` ${task.due_time.slice(0,5)}` : ''}`
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm text-un1t-subtle">
      {due && (isOverdue ? <Tag tone="rose">Overdue, {due}</Tag> : <span>Due {due}</span>)}
      {task.priority && <Tag tone={priority?.tone || 'neutral'}>{priority?.label || task.priority}</Tag>}
      {task.project && <Tag>{task.project}</Tag>}
      {task.contacts && (
        <Link href={`/contacts/${task.contacts.id}`} className="relative max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3 max-md:after:content-[''] inline-flex items-center gap-1 font-medium text-un1t-text hover:underline" onClick={e => e.stopPropagation()}>
          <User size={14} aria-hidden="true" /> {task.contacts.name}
        </Link>
      )}
      {task.profiles && <span>{task.profiles.full_name}</span>}
    </div>
  )
}

function TaskCard({ task, dragging, zone }) {
  return (
    <div className={`cursor-grab rounded-xl border border-un1t-border bg-un1t-bg px-3.5 py-3 ${dragging ? 'shadow-lg' : ''}`}>
      <p className="break-words font-semibold text-un1t-text">{task.subject}</p>
      {task.note && <p className="mt-0.5 line-clamp-2 break-words text-sm text-un1t-subtle">{task.note}</p>}
      <TaskFacts task={task} zone={zone} />
    </div>
  )
}

function TaskListRow({ task, zone, onStatus }) {
  const done = task.status === 'done'
  return (
    <div className="flex items-start gap-1 py-2">
      <button
        type="button"
        onClick={() => onStatus?.(task.id, done ? 'todo' : 'done')}
        disabled={!onStatus}
        className="-ml-2.5 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-un1t-subtle hover:text-un1t-text disabled:cursor-default disabled:hover:text-un1t-subtle"
        aria-label="Toggle done"
      >
        {done ? <CheckCircle2 size={20} className="text-tone-mint-ink" /> : <Circle size={20} />}
      </button>
      <div className="min-w-0 flex-1 py-2">
        <p className={`break-words font-semibold ${done ? 'text-un1t-subtle line-through' : 'text-un1t-text'}`}>{task.subject}</p>
        <TaskFacts task={task} zone={zone} />
      </div>
    </div>
  )
}

function NewTaskModal({ onClose, onCreate, profiles, projects }) {
  const [subject, setSubject] = useState('')
  const [note, setNote] = useState('')
  const [assigneeId, setAssigneeId] = useState('')
  const [priority, setPriority] = useState('')
  const [project, setProject] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [dueTime, setDueTime] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function submit() {
    if (!subject.trim()) {
      setError('Subject is required.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onCreate({
        subject: subject.trim(),
        note: note.trim() || null,
        assignee_id: assigneeId || null,
        priority: priority || null,
        project: project.trim() || null,
        due_date: dueDate || null,
        due_time: dueTime || null,
        type: 'task',
      })
      onClose()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="New task"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={saving} disabled={!subject.trim()}>{saving ? 'Saving…' : 'Create task'}</Button>
        </>
      )}
    >
      <div className="space-y-4">
        <Field id="task-subject" label="Subject" required>
          {(p) => (
            <input {...p} autoFocus value={subject} onChange={e => setSubject(e.target.value)}
              placeholder="e.g. Follow up with Sarah re: trial" className={`${INPUT} w-full`} />
          )}
        </Field>
        <Field id="task-note" label="Notes">
          {(p) => (
            <textarea {...p} value={note} onChange={e => setNote(e.target.value)} rows={3}
              placeholder="Optional context" className={`${INPUT} w-full`} />
          )}
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="task-assignee" label="Assignee">
            {(p) => (
              <select {...p} value={assigneeId} onChange={e => setAssigneeId(e.target.value)} className={`${INPUT} w-full`}>
                <option value="">Unassigned</option>
                {(profiles || []).map(x => (
                  <option key={x.id} value={x.id}>{x.full_name || x.email || x.id.slice(0, 8)}</option>
                ))}
              </select>
            )}
          </Field>
          <Field id="task-priority" label="Priority">
            {(p) => (
              <select {...p} value={priority} onChange={e => setPriority(e.target.value)} className={`${INPUT} w-full`}>
                <option value="">None</option>
                {PRIORITIES.map(x => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select>
            )}
          </Field>
          <Field id="task-due-date" label="Due date">
            {(p) => <input {...p} type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className={`${INPUT} w-full`} />}
          </Field>
          <Field id="task-due-time" label="Due time">
            {(p) => <input {...p} type="time" value={dueTime} onChange={e => setDueTime(e.target.value)} className={`${INPUT} w-full`} />}
          </Field>
        </div>
        <Field id="task-project" label="Project (free-text tag)">
          {(p) => (
            <input {...p} value={project} onChange={e => setProject(e.target.value)} placeholder="e.g. marketing, ops, product"
              list="task-project-suggestions" className={`${INPUT} w-full`} />
          )}
        </Field>
        <datalist id="task-project-suggestions">
          {projects.map(x => <option key={x} value={x} />)}
        </datalist>

        {error && (
          <p role="alert" className="flex items-center gap-1.5 text-sm text-un1t-danger">
            <AlertCircle size={16} className="shrink-0" aria-hidden="true" /> {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
