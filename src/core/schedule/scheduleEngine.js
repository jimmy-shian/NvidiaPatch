/**
 * Scheduled Tasks Engine & Preferences Bridge for AppWidget / Native AlarmManager
 * Facade re-exporting modularized schedule submodules for full backwards compatibility.
 */
export {
  isScheduleConversation,
  formatScheduleRunTitle,
  calculateNextRunTime
} from './scheduleTime';

export {
  WIDGET_SUMMARY_MAX_CJK_CHARS,
  WIDGET_SUMMARY_MAX_ASCII_CHARS,
  WIDGET_FULL_CONTENT_MAX_CHARS,
  SCHEDULE_SUMMARY_DIRECTIVE,
  cleanTaskSummary,
  formatWidgetScrollableContent,
  buildFallbackWidgetSummary,
  extractScheduleResultAndSummary,
  buildScheduleHistoryContext
} from './widgetSummaryFormatter';

export {
  MAX_RUN_HISTORY_PER_TASK,
  isTaskExecuting
} from './scheduleState';

export {
  getSelectedWidgetTaskId,
  setSelectedWidgetTaskId,
  writeWidgetLatestTask,
  syncWidgetAndNativeSchedules,
  syncPendingNativeTaskResults
} from './nativeScheduleBridge';

export {
  advanceStaleTask,
  executeScheduledTask,
  deleteScheduleRunHistory,
  clearScheduleRunHistory,
  syncRegeneratedScheduleConversation
} from './scheduleRunner';
