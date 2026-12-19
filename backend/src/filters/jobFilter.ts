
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
