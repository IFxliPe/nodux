import type { ExploreResponse, FilterClause } from "@/lib/api/exploreTypes";

export type PageProps = {
  data: ExploreResponse;
  filters: FilterClause[];
  onPick(column: string, value: string): void;
};
