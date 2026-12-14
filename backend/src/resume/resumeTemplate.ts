
export interface ResumeLink {
    label: string;
    url: string;
}

export interface ResumeBullet {
    id: string;
    text: string;
}

export interface ResumeEntry {
    id: string;
    title: string;
    organization?: string;
    period: string;
    technologies?: string[];
    links?: ResumeLink[];
    bullets: ResumeBullet[];
}

export interface ResumeEducation {
    school: string;
    degree: string;
    major: string;
    expectedGraduation: string;
    gpa?: string;
    coursework: string[];
}

export interface ResumeSkillGroup {
    label: string;
    skills: string[];
}

export interface ResumeData {
    contact: {
        fullName: string;
        phone: string;
        email: string;
        location: string;
        links: ResumeLink[];
    };

    education: ResumeEducation[];
    experience: ResumeEntry[];
    projects: ResumeEntry[];
    skills: ResumeSkillGroup[];
}

export type ResumeSection =
    | "education"
    | "experience"
    | "projects"
    | "skills";

export interface ResumeTemplate {
    page: {
        size: "letter";
        orientation: "portrait";
        columns: 1;
        targetPages: 1;
    };

    sectionOrder: ResumeSection[];

    sectionTitles: Record<ResumeSection, string>;
}

export const resumeTemplate: ResumeTemplate = {
    page: {
        size: "letter",
        orientation: "portrait",
        columns: 1,
        targetPages: 1
    },

    sectionOrder: [
        "education",
        "experience",
        "projects",
        "skills"
    ],

    sectionTitles: {
        education: "EDUCATION",
        experience: "EXPERIENCE",
        projects: "PROJECTS",
        skills: "TECHNICAL SKILLS"
    }
};
