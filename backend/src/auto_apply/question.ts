// One question on an application form, as the extension reads it
export type Question = {
  id: string;
  label: string;
  type: string;
  options: string[];
  required: boolean;
};

// A multi-select answer is saved as a JSON list; anything else is one answer
export function parseSelections(value: string): string[] {
  try {
    const parsed = JSON.parse(value);

    if (
      Array.isArray(parsed) &&
      parsed.every(item => typeof item === "string")
    ) {
      return [...new Set<string>(parsed)];
    }
  } catch {
    // Single answer
  }

  return [value];
}
