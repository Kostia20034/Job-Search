/*
 * The memory for answers
 *
 * In plain words: saves an answer so the user doesn't have to type it again. Personal, pay, place
 * and company-specific answers are kept for that one job only.
 */

import fs from "node:fs";
import path from "node:path";

// One remembered question and its answer; "reusable" means it may be used for other jobs
type SavedAnswer = {
  question: string;
  answer: string;
  jobId?: string;
  reusable?: boolean;
};

const filePath = path.resolve("answers.json");

// Makes two ways of writing the same question equal ("Your Name *" and "your name")
export function normalize(text: string): string {
  return text.toLowerCase().replace(/\*/g, "").replace(/\s+/g, " ").trim();
}

// Remembers one answer and decides whether other jobs may use it
export function saveReusableAnswer(question: string, answer: string, jobId: string): void {
  if (!question.trim() || !answer.trim()) return;

  const saved: SavedAnswer[] = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf8")) : [];

  // Keep contextual and sensitive answers job-specific
  const contextual =
    /sponsor|visa|citizen|refugee|export control|clearance|work authorization|authorized to work|relocat|location|office|commut|on.?site|hybrid|salary|start date|hear about|this company|this position|this role|specific role|\bwhy\b|interested in|motivat/i.test(
      question
    );

  const existing = saved.find(
    item => normalize(item.question) === normalize(question) && item.jobId === jobId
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

  fs.writeFileSync(tempPath, JSON.stringify(saved, null, 2), "utf8");

  fs.renameSync(tempPath, filePath);

  console.log(`Learned answer: ${question} -> ${answer}`);
}
