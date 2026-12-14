import fs from "node:fs";
import path from "node:path";

type SavedAnswer = {
  question: string;
  answer: string;
  jobId?: string;
  reusable?: boolean;
};

const filePath = path.resolve("answers.json");

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function saveReusableAnswer(
  question: string,
  answer: string,
  jobId: string
): void {
  if (!question.trim() || !answer.trim()) return;

  const saved: SavedAnswer[] = fs.existsSync(filePath)
    ? JSON.parse(fs.readFileSync(filePath, "utf8"))
    : [];

  // Keep contextual and sensitive answers job-specific
  const contextual =
    /sponsor|visa|citizen|refugee|export control|clearance|work authorization|authorized to work|relocat|location|office|commut|on.?site|hybrid|salary|start date|hear about|this company|this position|this role|specific role|\bwhy\b|interested in|motivat/i
      .test(question);

  const existing = saved.find(
    item =>
      normalize(item.question) === normalize(question) &&
      item.jobId === jobId
  );

  if (existing) {
    existing.answer = answer;
    existing.reusable = !contextual;
  } else {
    saved.push({
      question,
      answer,
      jobId,
      reusable: !contextual
    });
  }

  // Write to temporary file before replacing original
  const tempPath = `${filePath}.tmp`;

  fs.writeFileSync(
    tempPath,
    JSON.stringify(saved, null, 2),
    "utf8"
  );

  fs.renameSync(tempPath, filePath);

  console.log(`Learned answer: ${question} -> ${answer}`);
}