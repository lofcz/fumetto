import rawDocs from "./docs.json";

export interface FumettoDesignSystemFonts {
  allowed: string[];
  forbidden: string[];
}

export interface FumettoDesignSystem {
  summary: string;
  coordinateSystem: string;
  fonts: FumettoDesignSystemFonts;
  tokens: Record<string, string>;
}

export interface FumettoDomainDoc {
  title: string;
  summary: string;
  whenToUse?: string;
}

export interface FumettoCommandDoc {
  summary: string;
  whenToUse?: string;
  params?: Record<string, string>;
  returns?: string;
  example?: Record<string, unknown>;
  notes?: string[];
}

export interface FumettoDesignGuide {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  body: string;
}

export interface FumettoAgenticDocs {
  version: 1;
  summary: string;
  designSystem: FumettoDesignSystem;
  domains: Record<string, FumettoDomainDoc>;
  commands: Record<string, FumettoCommandDoc>;
  guides: FumettoDesignGuide[];
}

export interface FumettoCommandRegistryEntry {
  readonly mutates: boolean;
}

export type FumettoCommandRegistryView =
  | ReadonlyMap<string, FumettoCommandRegistryEntry>
  | Readonly<Record<string, FumettoCommandRegistryEntry>>;

export interface FumettoCommandDescription {
  name: string;
  domain: string;
  mutates: boolean;
  summary: string;
  whenToUse?: string;
  params?: Record<string, string>;
  returns?: string;
  example?: Record<string, unknown>;
  notes?: string[];
}

export interface FumettoDomainSummary {
  id: string;
  title: string;
  summary: string;
  whenToUse?: string;
  commandCount: number;
  commands: string[];
}

export const AGENTIC_DOCS: FumettoAgenticDocs = rawDocs as FumettoAgenticDocs;

function toEntries(
  registry: FumettoCommandRegistryView,
): Array<[string, FumettoCommandRegistryEntry]> {
  if (registry instanceof Map) {
    return Array.from(registry.entries());
  }
  return Object.entries(registry);
}

function getEntry(
  registry: FumettoCommandRegistryView,
  commandType: string,
): FumettoCommandRegistryEntry | undefined {
  if (registry instanceof Map) {
    return registry.get(commandType);
  }
  return Object.prototype.hasOwnProperty.call(registry, commandType)
    ? (registry as Readonly<Record<string, FumettoCommandRegistryEntry>>)[commandType]
    : undefined;
}

function extractDomain(commandType: string): string {
  const dot = commandType.indexOf(".");
  return dot > 0 ? commandType.slice(0, dot) : commandType;
}

/**
 * Lists all active command domains from the live command registry, enriched with docs.json metadata.
 */
export function listAgenticDomains(registry: FumettoCommandRegistryView): FumettoDomainSummary[] {
  const entries = toEntries(registry);
  const grouped = new Map<string, string[]>();

  for (const [name] of entries) {
    const domain = extractDomain(name);
    const list = grouped.get(domain);
    if (list) {
      list.push(name);
    } else {
      grouped.set(domain, [name]);
    }
  }

  const orderedDomainIds = [
    ...Object.keys(AGENTIC_DOCS.domains).filter((id) => grouped.has(id)),
    ...Array.from(grouped.keys()).filter((id) => !AGENTIC_DOCS.domains[id]),
  ];

  return orderedDomainIds.map((id) => {
    const commands = grouped.get(id) ?? [];
    const doc = AGENTIC_DOCS.domains[id];
    return {
      id,
      title: doc?.title ?? id,
      summary: doc?.summary ?? `Commands in the "${id}" domain.`,
      ...(doc?.whenToUse ? { whenToUse: doc.whenToUse } : {}),
      commandCount: commands.length,
      commands,
    };
  });
}

/**
 * Describes a specific registered command, or lists all domains when `commandType` is omitted.
 */
export function describeAgenticCommand(
  registry: FumettoCommandRegistryView,
  commandType: string,
): FumettoCommandDescription | null;
export function describeAgenticCommand(
  registry: FumettoCommandRegistryView,
  commandType?: undefined,
): FumettoDomainSummary[];
export function describeAgenticCommand(
  registry: FumettoCommandRegistryView,
  commandType?: string,
): FumettoCommandDescription | FumettoDomainSummary[] | null;
export function describeAgenticCommand(
  registry: FumettoCommandRegistryView,
  commandType?: string,
): FumettoCommandDescription | FumettoDomainSummary[] | null {
  if (!commandType) {
    return listAgenticDomains(registry);
  }

  const entry = getEntry(registry, commandType);
  if (!entry) {
    return null;
  }

  const doc = AGENTIC_DOCS.commands[commandType];
  const domain = extractDomain(commandType);

  return {
    name: commandType,
    domain,
    mutates: Boolean(entry.mutates),
    summary: doc?.summary ?? `Execute "${commandType}".`,
    ...(doc?.whenToUse ? { whenToUse: doc.whenToUse } : {}),
    ...(doc?.params ? { params: doc.params } : {}),
    ...(doc?.returns ? { returns: doc.returns } : {}),
    ...(doc?.example ? { example: doc.example } : {}),
    ...(doc?.notes ? { notes: doc.notes } : {}),
  };
}

/**
 * Returns all pedagogical authoring guides, or a specific guide by id (null if unknown id).
 */
export function getAgenticGuide(id?: string): FumettoDesignGuide | FumettoDesignGuide[] | null {
  if (!id) {
    return AGENTIC_DOCS.guides;
  }
  return AGENTIC_DOCS.guides.find((guide) => guide.id === id) ?? null;
}
