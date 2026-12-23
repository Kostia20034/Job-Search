/*
 * The layout of a resume
 *
 * In plain words: describes the parts of a resume (education, experience, projects, skills) and
 * how the page looks.
 */

// A link, such as LinkedIn or GitHub
export interface ResumeLink {
  label: string;
  url: string;
}

// One bullet point
export interface ResumeBullet {
  id: string;
  text: string;
}

// One job or project
export interface ResumeEntry {
  id: string;
  title: string;
  organization?: string;
  period: string;
  technologies?: string[];
  links?: ResumeLink[];
  bullets: ResumeBullet[];
}

// One school
export interface ResumeEducation {
  school: string;
  degree: string;
  major: string;
  expectedGraduation: string;
  gpa?: string;
  coursework: string[];
}

// A group of skills under one name
export interface ResumeSkillGroup {
  label: string;
  skills: string[];
}

// Everything a resume contains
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

export type ResumeSection = "education" | "experience" | "projects" | "skills";

// How the page is laid out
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

// The layout: one page, with the sections in this order
export const resumeTemplate: ResumeTemplate = {
  page: {
    size: "letter",
    orientation: "portrait",
    columns: 1,
    targetPages: 1
  },

  sectionOrder: ["education", "experience", "projects", "skills"],

  sectionTitles: {
    education: "EDUCATION",
    experience: "EXPERIENCE",
    projects: "PROJECTS",
    skills: "TECHNICAL SKILLS"
  }
};
