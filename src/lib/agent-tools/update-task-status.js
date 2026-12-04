// MCPWRITES.1 — `update_task_status`: move a task between the /activities
// columns (to do, in progress, done, cancelled). The write is setTaskStatus
// (src/lib/activity-web-writes.js), the function behind
// POST /api/activities/tasks/[id]/status: pinned to kind 'task' and to this
// studio, so a task at another studio, an auto-logged event and a random uuid
// all match nothing and are one not_found.
// Gate: the web task rule at the studio (canWriteActivitiesAt: Tasks AND
// Contacts), the status route's own gate. Not manager-only: the CRM lets
// anyone with Tasks tick a task off.

import { z } from 'zod'
import { defineTool, ToolRefusal } from './registry.js'
import { canWriteActivitiesAt } from '@/lib/activity-write-gate'
import { setTaskStatus } from '@/lib/activity-web-writes'
import { uuidLike } from '@/lib/schemas'

export default defineTool({
  name: 'update_task_status',
  title: 'Update task status',
  description: 'Set a task\'s status at the studio (get the task id from list_tasks): todo, in_progress, done or '
    + 'cancelled. This writes to the CRM: confirm with the user first and never retry on your own. Needs the Tasks '
    + 'and Contacts permissions.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    task_id: uuidLike.describe('The task (list_tasks).'),
    status: z.enum(['todo', 'in_progress', 'done', 'cancelled']).describe('The new status.'),
  }),
  gate: (user, studioId) => canWriteActivitiesAt(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, studio } = ctx
    const result = await setTaskStatus(db, { taskId: input.task_id, locationId: studio.id, status: input.status })
    if (!result.ok) {
      if (result.code === 'gone') throw new ToolRefusal('not_found', 'Task not found at this studio.')
      throw new Error('Failed to change the task')
    }
    return { success: true, task: result.task }
  },
})
