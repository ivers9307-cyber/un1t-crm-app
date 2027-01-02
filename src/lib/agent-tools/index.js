// MCP.1 — every agent tool, in the order of the MCP.1 design's tool list.
// A new tool module is added here exactly once (tests/agent-tools-guard.test.js).

import whoami from './whoami.js'
import getShifts from './get-shifts.js'
import getTimeOff from './get-time-off.js'
import getHolidayAllowance from './get-holiday-allowance.js'
import listStaff from './list-staff.js'
import listShiftTemplates from './list-shift-templates.js'
import createShift from './create-shift.js'
import staffHoursReport from './staff-hours-report.js'
import staffCostReport from './staff-cost-report.js'
import searchContacts from './search-contacts.js'
import getContact from './get-contact.js'
import listPipeline from './list-pipeline.js'
import listTasks from './list-tasks.js'
import createContact from './create-contact.js'
import createActivity from './create-activity.js'
import getClasses from './get-classes.js'
import getClassRoster from './get-class-roster.js'
import getAppointments from './get-appointments.js'
import listEmailSegments from './list-email-segments.js'
import countEmailAudience from './count-email-audience.js'
import listEmailImages from './list-email-images.js'
import listEmailCampaigns from './list-email-campaigns.js'
import getEmailCampaign from './get-email-campaign.js'
import createEmailDraft from './create-email-draft.js'
import updateEmailDraft from './update-email-draft.js'
import cancelEmailCampaign from './cancel-email-campaign.js'
import sendEmailForApproval from './send-email-for-approval.js'
import duplicateEmailCampaign from './duplicate-email-campaign.js'
import sampleEmailAudience from './sample-email-audience.js'
import checkEmailAudience from './check-email-audience.js'
import listContactLists from './list-contact-lists.js'
import createContactList from './create-contact-list.js'
import createEmailSegment from './create-email-segment.js'
import updateEmailSegment from './update-email-segment.js'
import listEmailTemplates from './list-email-templates.js'
import createEmailDraftFromTemplate from './create-email-draft-from-template.js'
import listInboxConversations from './list-inbox-conversations.js'
import getInboxConversation from './get-inbox-conversation.js'
import getInboxCatchup from './get-inbox-catchup.js'
import updateContact from './update-contact.js'
import movePipelineCard from './move-pipeline-card.js'
import setPipelineCold from './set-pipeline-cold.js'
import updateTaskStatus from './update-task-status.js'
import requestTimeOff from './request-time-off.js'
import decideTimeOff from './decide-time-off.js'
import listEmailRecipients from './list-email-recipients.js'
import deleteEmailSegment from './delete-email-segment.js'
import requestEmailImageUpload from './request-email-image-upload.js'
import startEmailImageUpload from './start-email-image-upload.js'
import finishEmailImageUpload from './finish-email-image-upload.js'
import createEmailTemplate from './create-email-template.js'
import updateEmailTemplate from './update-email-template.js'
import listEmailSequences from './list-email-sequences.js'
import getEmailSequence from './get-email-sequence.js'
import createEmailSequenceDraft from './create-email-sequence-draft.js'
import updateEmailSequenceDraft from './update-email-sequence-draft.js'
import bookClass from './book-class.js'
import cancelClassBooking from './cancel-class-booking.js'
import moveClassBooking from './move-class-booking.js'
import listWhatsappTemplates from './list-whatsapp-templates.js'
import countWhatsappAudience from './count-whatsapp-audience.js'
import sampleWhatsappAudience from './sample-whatsapp-audience.js'
import listWhatsappBroadcasts from './list-whatsapp-broadcasts.js'
import getWhatsappBroadcast from './get-whatsapp-broadcast.js'
import createWhatsappBroadcastDraft from './create-whatsapp-broadcast-draft.js'
import updateWhatsappBroadcastDraft from './update-whatsapp-broadcast-draft.js'
import discardWhatsappBroadcastDraft from './discard-whatsapp-broadcast-draft.js'
import sendWhatsappBroadcastTest from './send-whatsapp-broadcast-test.js'
import listConversionTargets from './list-conversion-targets.js'
import getBusinessMetrics from './get-business-metrics.js'

/** @type {ReadonlyArray<ReturnType<typeof import('./registry.js').defineTool>>} */
export const TOOLS = Object.freeze([
  whoami,
  getShifts,
  getTimeOff,
  getHolidayAllowance,
  listStaff,
  listShiftTemplates,
  createShift,
  staffHoursReport,
  staffCostReport,
  searchContacts,
  getContact,
  listPipeline,
  listTasks,
  createContact,
  createActivity,
  getClasses,
  getClassRoster,
  getAppointments,
  listEmailSegments,
  countEmailAudience,
  listEmailImages,
  listEmailCampaigns,
  getEmailCampaign,
  createEmailDraft,
  updateEmailDraft,
  cancelEmailCampaign,
  sendEmailForApproval,
  duplicateEmailCampaign,
  sampleEmailAudience,
  checkEmailAudience,
  listContactLists,
  createContactList,
  createEmailSegment,
  updateEmailSegment,
  listEmailTemplates,
  createEmailDraftFromTemplate,
  listInboxConversations,
  getInboxConversation,
  getInboxCatchup,
  // MCPWRITES.1 — staff writes, each on the web route's own function.
  updateContact,
  movePipelineCard,
  setPipelineCold,
  updateTaskStatus,
  requestTimeOff,
  decideTimeOff,
  // MCPWRITES.2 — email gaps, part A.
  listEmailRecipients,
  deleteEmailSegment,
  // MCPWRITES.2 — email gaps, part B.
  requestEmailImageUpload,
  // MCPPHOTO.1 — the agent uploads the picture itself.
  startEmailImageUpload,
  finishEmailImageUpload,
  createEmailTemplate,
  updateEmailTemplate,
  // MCPWRITES.2 — email gaps, part C: sequences, read and drafts only.
  listEmailSequences,
  getEmailSequence,
  createEmailSequenceDraft,
  updateEmailSequenceDraft,
  // MCPWRITES.3 — class bookings, through the staff Book panel's own code.
  bookClass,
  cancelClassBooking,
  moveClassBooking,
  // MCPWABROADCAST.1 — WhatsApp broadcasts: read, and drafts only. A person
  // presses Send in the CRM; every table access is in
  // src/lib/whatsapp-broadcasts-for-agents.js.
  listWhatsappTemplates,
  countWhatsappAudience,
  sampleWhatsappAudience,
  listWhatsappBroadcasts,
  getWhatsappBroadcast,
  createWhatsappBroadcastDraft,
  updateWhatsappBroadcastDraft,
  // MCPWABROADCAST.2 — discard a draft an agent made; and the ONE send a tool
  // can make: a test to the person's own number.
  discardWhatsappBroadcastDraft,
  sendWhatsappBroadcastTest,
  // MCPAGENT.3 — the morning sales brief's read: who is booked in and worth a
  // conversation, class by class. Every table access is in
  // src/lib/studio-agents/sales-brief/.
  listConversionTargets,
  // BIZBRIEF.1 — the weekly business brief's read: counts only, week over
  // week. Every table access is in src/lib/studio-agents/business-brief/.
  getBusinessMetrics,
])
