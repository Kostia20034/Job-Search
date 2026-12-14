import fs from "node:fs";
import path from "node:path";

import type { Question } from "./extractQuestions.js";
import type { AIAnswer } from "./groq.js";

import { normalize } from "./answerMemory.js";
import { parseSelections } from "./answerMapper.js";

import {
  resolveProfileAnswer,
  isWorkAuthorizationQuestion
} from "./profileAnswers.js";

type SavedAnswer = {
  question: string;
  answer: string;
  jobId?: string;
  reusable?: boolean;
};

export function reuseAnswers(questions: Question[]) {

  const filePath = path.resolve("answers.json");
  const profilePath = path.resolve("profile.json");

  const profile = JSON.parse(
    fs.readFileSync(profilePath, "utf8")
  );

  const saved: SavedAnswer[] = fs.existsSync(filePath)
    ? JSON.parse(fs.readFileSync(filePath, "utf8"))
    : [];

  const reused: AIAnswer[] = [];
  const remaining: Question[] = [];

  const answerMap = new Map<string, Set<string>>();

  const contextual =
    /relocat|location|office|commut|on.?site|hybrid|salary|start date|hear about|this company|this position|this role|specific role|\bwhy\b|interested in|motivat/i;

  // Build saved answer map
  for (const item of saved) {

    if (item.reusable === false) continue;

    if (
      isWorkAuthorizationQuestion(item.question) ||
      contextual.test(item.question)
    ) {
      continue;
    }

    if (!item.answer?.trim()) continue;

    const key = normalize(item.question);

    if (!answerMap.has(key)) {
      answerMap.set(key, new Set());
    }

    answerMap.get(key)!.add(item.answer);
  }

  // Process questions
  for (const question of questions) {

    if (
      question.type === "file" ||
      !question.label.trim()
    ) {
      remaining.push(question);
      continue;
    }

    // 1. Try verified profile
    const profileAnswer = resolveProfileAnswer(
      question,
      profile
    );

    if (profileAnswer) {
      reused.push(profileAnswer);
      continue;
    }

    // 2. Protect unresolved sensitive questions
    if (isWorkAuthorizationQuestion(question.label)) {
      remaining.push(question);
      continue;
    }

    // 3. Try saved answer memory
    const matches = answerMap.get(
      normalize(question.label)
    );

    if (!matches || matches.size === 0) {
      remaining.push(question);
      continue;
    }

    let answer: string;

    // Multiple-choice checkboxes
    if (question.type === "checkbox") {

      const normalizedMatches = new Set(
        [...matches].map(value =>
          JSON.stringify(
            parseSelections(value).sort()
          )
        )
      );

      if (normalizedMatches.size !== 1) {
        remaining.push(question);
        continue;
      }

      answer = [...normalizedMatches][0]!;

      const selected = parseSelections(answer);

      const valid =
        selected.length > 0 &&
        selected.every(option =>
          question.options.includes(option)
        );

      if (!valid) {
        remaining.push(question);
        continue;
      }

    } else {

      // Single-choice and text answers
      if (matches.size !== 1) {
        remaining.push(question);
        continue;
      }

      answer = [...matches][0]!;

      if (!answer?.trim()) {
        remaining.push(question);
        continue;
      }

      if (
        question.options?.length &&
        !question.options.includes(answer)
      ) {
        remaining.push(question);
        continue;
      }
    }

    reused.push({
      id: question.id,
      value: answer,
      status: "answered"
    });

    console.log(
      `Reusing: ${question.label} -> ${answer}`
    );
  }

  console.log(`Reused answers: ${reused.length}`);
  console.log(`Remaining questions: ${remaining.length}`);

  return { reused, remaining };
}