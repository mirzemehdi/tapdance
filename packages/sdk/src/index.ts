export { Tapdance, leaseCommand, summarize, type TapdanceOptions, type LeaseOptions, type DeviceSummary, type HumanRequest, type MachineAutoHook, type MachineAutoInput } from "./tapdance.js";
export { createProvider } from "./provider-factory.js";
export { CloudApi, cloudApiFor, cloudError, type CloudMe, type CloudMachine, type CloudEnsureRequest } from "./cloud/api.js";
export { sendFeedback, type FeedbackInput } from "./cloud/feedback.js";
export { cloudMachineHook, guardHash, guardLabel, newGuardSecret, CLOUD_TOKEN_DAYS, type CloudHookOptions } from "./cloud/machine.js";
export { RoutingProvider, servedPlatforms, TARGET_PROBE_MS, type RouteTarget } from "./routing-provider.js";
export { runKeepalive, renewIfDue, type KeepaliveOptions, type RenewOutcome } from "./keepalive.js";
export { hostChecks, probeKvm, kvmChecks, probeAndroid, androidChecks, iosChecks, findAndroidSdk, type KvmReport, type AndroidReport } from "./host-checks.js";
export {
  ScenarioSchema,
  StepSchema,
  STEP_ARGS,
  STEP_ACTIONS,
  validateScenario,
  parseScenario,
  stringifyScenario,
  loadScenario,
  runScenario,
  describeStep,
  renderScenarioMarkdown,
  scenarioFromToolCalls,
  type Scenario,
  type ScenarioInput,
  type ScenarioStep,
  type StepAction,
  type StepStatus,
  type StepReport,
  type ScenarioReport,
  type RunScenarioOptions,
  type RecordedToolCall,
} from "./scenario.js";
export { type Verdict, type VerdictStatus, type Criterion } from "./baseline.js";
export { runMatrix, MATRIX_VARIANTS, MATRIX_VARIANT_NAMES, type MatrixReport, type MatrixVariant, type MatrixFlag, type MatrixAppearance, type MatrixRestoredSetting, type RunMatrixOptions } from "./matrix.js";
export { downscalePng } from "./image.js";
export {
  parseProofReport,
  parseProofMatrix,
  renderProofComment,
  renderProofMedia,
  PROOF_COMMENT_MARKER,
  PROOF_MEDIA_MARKER,
  type ProofReport,
  type ProofMatrix,
  type ProofRow,
  type ProofEnd,
  type ProofComment,
  type ProofCommentOptions,
  type ProofMediaFile,
  type ProofMediaOptions,
} from "./proof-comment.js";
export { proofFindings, proofSummary, renderSummaryHtml, renderSummaryMessage, type ProofFindings, type ProofSummary, type ProofSummaryRun } from "./proof-summary.js";
export * from "@tapdance/core";
export { TOOLS as TOOL_REGISTRY, findTool, runTool, toolStatus, locate, type ToolSpec, type ToolRun, type ToolStatus } from "./tools.js";
export { isPrivateHost, TESTED_SIMLOCK_VERSION, readLocalProfile, defaultProfilePath, deviceCommands, withInstallHintFor, type SimlockConnection, type DeviceCommand } from "@tapdance/provider-simlock";
export { createProfile, editProfile, deleteProfile, listProfiles, installedImages, type ProfileCreateOptions } from "./profiles.js";
export { PROFILE_PROVIDER, type ProfileRecord } from "@tapdance/provider-simlock";
export { auditScreen, type AuditReport, type AuditFinding, type AuditRule } from "./audit.js";
export { type CheckResult, type CheckId, type CheckStatus } from "./checks.js";
export {
  FINDINGS_FILE,
  parseFindings,
  readFindings,
  mergeFindings,
  type Finding,
  type FindingCheckpoint,
  type FindingsFile,
  type FindingSource,
  type FindingEvidence,
  type MergedFinding,
  type MergedFindings,
} from "./findings.js";
export { addFinding, latestRunDir, type AddFindingInput, type AddFindingOptions, type AddFindingResult } from "./add-finding.js";
export {
  TESTER_TYPES_FOLDER,
  TesterTypeSchema,
  builtInTesterTypes,
  getTesterType,
  listTesterTypes,
  parseTesterType,
  testerBrief,
  testerTypeSummary,
  testerTypesDir,
  testerVariantProblem,
  validateTesterType,
  type ListedTesterType,
  type TesterBriefOptions,
  type TesterType,
} from "./tester.js";
export { writeFindingReplay, recordFindingReplay, replayFinding, REPLAY_LIMITS, type FindingReplayInput, type WrittenFindingReplay, type RecordFindingReplayInput, type FindingReplayResult, type ReplayFindingOptions, type WriteFindingReplayOptions } from "./finding-replay.js";
export { REPLAY_WORDS, type FindingReplay, type ReplayStatus } from "./findings.js";
export { PERSONAS_FOLDER, PersonaSchema, builtInPersonas, getPersona, listPersonas, parsePersona, personaBrief, personaSummary, personasDir, type ListedPersona, type Persona } from "./persona.js";
