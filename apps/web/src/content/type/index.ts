import { stage0 } from "./stage0";
import { stage1 } from "./stage1";
import { stage2 } from "./stage2";
import type { TypeStage } from "./types";

export const TYPE_STAGES: TypeStage[] = [stage0, stage1, stage2];
export type { Step, TypeStage } from "./types";
