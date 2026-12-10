/** Shared props for dashboard charts. Handlers are wired in Task 7. */
export interface HoverTarget {
  column: string;
  code: number;
}

export interface ChartLinks {
  labels(code: number): string;
  highlight: HoverTarget | null;
  selected: number[];
  onHover(target: HoverTarget | null): void;
  onPick(code: number): void;
  /** Codes that carry a note (a small marker on the bar or point). */
  noted?: ReadonlySet<number>;
}

export const NO_LINKS: Omit<ChartLinks, "labels"> = {
  highlight: null,
  selected: [],
  onHover: () => {},
  onPick: () => {},
};
