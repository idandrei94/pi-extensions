import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerBtw } from "./src/btw.ts";
import { trustPrivateCa } from "./src/ca.ts";
import { registerCompaction } from "./src/compaction.ts";
import { loadConfig } from "./src/config.ts";
import { registerFork } from "./src/fork.ts";
import { registerGoal } from "./src/goal.ts";
import { registerImagePaste } from "./src/image-paste.ts";
import { registerImages } from "./src/images.ts";
import { registerJobPanel } from "./src/job-panel.ts";
import { registerJobs } from "./src/jobs.ts";
import { registerMetrics } from "./src/metrics.ts";
import { registerPrompt } from "./src/prompt.ts";
import { registerProvider } from "./src/provider.ts";
import { registerQuestion } from "./src/question.ts";
import { registerSearsearch } from "./src/searsearch.ts";
import { registerSettingsMenu } from "./src/settings-menu.ts";
import { registerSubagentInbox } from "./src/subagent-inbox.ts";
import { registerSubagentPanel } from "./src/subagent-panel.ts";
import { registerSubagents } from "./src/subagents.ts";

export default function piHarness(pi: ExtensionAPI) {
  // Make StrixFold and SearXNG reachable without requiring NODE_EXTRA_CA_CERTS at launch.
  trustPrivateCa();

  const config = loadConfig(pi);

  registerProvider(pi, config);
  registerPrompt(pi, config);
  registerSearsearch(pi);
  registerQuestion(pi);
  registerSubagents(pi, config);
  registerSubagentInbox(pi);
  registerSubagentPanel(pi, config);
  registerJobs(pi, config);
  registerJobPanel(pi, config);
  registerGoal(pi, config);
  const images = registerImages(pi, config);
  registerMetrics(pi, config, images);
  registerImagePaste(pi);
  registerCompaction(pi, config);
  registerFork(pi);
  registerBtw(pi, config, images);
  registerSettingsMenu(pi, config);
}
