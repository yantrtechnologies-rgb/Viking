/** The how-to guide (Help in the menu). Plain text only: the Help page does the layout. */

export interface GuideTask {
  /** What the person wants to do, e.g. "Raise an invoice for delivered trips". */
  title: string;
  /** One action per step, in order, naming buttons and fields exactly as the screen does. */
  steps: string[];
  /** Something to know once the steps are done (what happens next, what cannot be undone). */
  note?: string;
}

export interface GuideSetting {
  /** The field, switch or choice as it is named on the screen. */
  name: string;
  /** What it does, the values it takes, and what to choose when unsure. */
  meaning: string;
}

export interface GuideTopic {
  /** kebab-case and unique across the whole guide; used in the page address (#id). */
  id: string;
  title: string;
  /** Where it sits in the menu, e.g. "Payments → Invoices". Left out when there is no menu entry. */
  where?: string;
  /** The address inside Viking, e.g. "/invoices", for the "Open this page" link. */
  path?: string;
  /** Screenshots from apps/web/public/guide, the main one first. */
  images?: Array<{ file: string; caption: string }>;
  /** Who uses it: roles, in plain words. */
  who: string;
  /** What it is used for: one paragraph per array entry. */
  purpose: string[];
  /** How it can be set up or configured. */
  setup?: { intro?: string; settings: GuideSetting[] };
  /** How to do the things people do here. */
  tasks: GuideTask[];
  /** Rules, limits and behaviour worth knowing. */
  goodToKnow?: string[];
}

export interface GuideSection {
  id: string;
  title: string;
  /** One or two sentences on what this part of Viking covers. */
  intro: string;
  topics: GuideTopic[];
}
