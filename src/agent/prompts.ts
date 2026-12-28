import base from "./prompts/base.md" with {type:"text"};
import source from "./prompts/source.md" with {type:"text"};
import calc from "./prompts/calc.md" with {type:"text"};
import show from "./prompts/show.md" with {type:"text"};
import audit from "./prompts/review.md" with {type:"text"};
import { kinds } from "../kinds";
import { menuGuide } from "../menu";

export const baseline = base.trim();
export const instructions = baseline;
export const review = audit.trim();

export function guide(topic: string) {
  if (topic === "review") return review;
  if (topic === "show") return show + menuGuide();
  if (topic !== "source" && topic !== "calc") throw Error("topic 请填 source、calc、show 或 review");
  return [topic === "source" ? source : calc,
    "每个产出都填 try 试用参数。以下是 v 的字段，? 表示可选，id 放在 v 外。盘口每档为 [价格,数量]。",
    ...kinds().map(k => k.name + (k.identity.includes("id") ? " 需 id" : "") + " " +
      Object.entries(k.fields).map(([f,r]) => f + (k.optional?.includes(f) ? "?" : "") + ":" + r).join(" ")),
  ].join("\n");
}
