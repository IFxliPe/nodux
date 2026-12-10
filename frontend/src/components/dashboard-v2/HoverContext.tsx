"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { HoverTarget } from "./charts/types";

type HoverValue = {
  hover: HoverTarget | null;
  setHover(target: HoverTarget | null): void;
};

const HoverCtx = createContext<HoverValue>({ hover: null, setHover: () => {} });

/** Linked hover across blocks and summary words. Never touches the
 * dashboard reducer, so hovering adds nothing to the undo history. */
export function HoverProvider({ children }: { children: ReactNode }) {
  const [hover, setHover] = useState<HoverTarget | null>(null);
  const value = useMemo(() => ({ hover, setHover }), [hover]);
  return <HoverCtx.Provider value={value}>{children}</HoverCtx.Provider>;
}

export function useHover(): HoverValue {
  return useContext(HoverCtx);
}
