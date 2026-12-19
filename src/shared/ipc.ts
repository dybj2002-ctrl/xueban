// IPC 通道常量（preload 与 main 共用）

export const CH = {
  // request / invoke
  appGetSnapshot: 'app:getSnapshot',
  appClearData: 'app:clearData',
  appLoadSampleLibrary: 'app:loadSampleLibrary',

  libraryPickDirectory: 'library:pickDirectory',
  libraryAdd: 'library:add',
  libraryRemove: 'library:remove',
  libraryRescan: 'library:rescan',
  libraryActivate: 'library:activate',

  docOpen: 'doc:open',
  docUpdateReading: 'doc:updateReading',
  docEmbed: 'doc:embed',

  settingsUpdate: 'settings:update',

  agentDetect: 'agent:detect',
  agentTestCustom: 'agent:testCustom',

  queueAdd: 'queue:add',
  queueUpdateQuestion: 'queue:updateQuestion',
  queueDelete: 'queue:delete',
  queueClear: 'queue:clear',
  queueSendAll: 'queue:sendAll',
  queueSendOne: 'queue:sendOne',
  queueRetry: 'queue:retry',
  queueCancelOne: 'queue:cancelOne',
  queueCancelAll: 'queue:cancelAll',

  annotationApply: 'annotation:apply',
  annotationRemove: 'annotation:remove',
  annotationMarkStale: 'annotation:markStale',

  clipboardWriteText: 'clipboard:writeText',
  shellOpenExternal: 'shell:openExternal',

  // events (main → renderer)
  evStatePatch: 'ev:statePatch',
  evAgentDelta: 'ev:agentDelta',
  evAgentStatus: 'ev:agentStatus',
  evScanProgress: 'ev:scanProgress',
  evToast: 'ev:toast',
} as const;
