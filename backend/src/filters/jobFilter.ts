
export interface Job {
    id: string;
    title: string;
    company_name: string;
    category?: string;
    active: boolean;
    is_visible: boolean;
    url: string;
}

export function isJob(value: unknown): value is Job {
    if (typeof value !== "object" || value === null) {
        return false;
    }

    const job = value as Record<string, unknown>;

    return (
        typeof job.id === "string" &&
        typeof job.title === "string" &&
        typeof job.company_name === "string" &&
        typeof job.url === "string" &&
        typeof job.active === "boolean" &&
        typeof job.is_visible === "boolean"
    );
}

export function calculatePriority(title: string): number {
    const t = title.toLowerCase();

    if (/backend|back.end/.test(t)) return 100;
    if (/software engineer|software develop|swe/.test(t)) return 90;
    if (/security engineer|application security/.test(t)) return 80;
    if (/sdet|qa automation|test automation/.test(t)) return 70;
    if (/devops|data engineer|ai engineer|ml engineer/.test(t)) return 60;

    return 0;
}
