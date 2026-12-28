"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ApiError, forgetTable, joinKeys, joinTables, profileDataset } from "@/lib/api/client";
import type { ProfileResponse } from "@/lib/api/exploreTypes";
import type { JoinRecipe, JoinResponse, JoinSuggestion } from "@/lib/api/joinTypes";
import { rememberSample, sampleFor } from "@/lib/api/tableTokens";
import { ACCEPTED_FILES } from "@/lib/explore/files";
import { COUNTRIES_SAMPLE, loadSample } from "@/lib/explore/samples";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { duplicatesLine, suggestionLabel } from "@/lib/join/view";

type Props = {
  /** The main table: the file on screen and its sheet. */
  main: File;
  mainSheet: string | null;
  mainProfile: ProfileResponse;
  busy: boolean;
  onJoined(file: File, profile: JoinResponse, recipe: JoinRecipe): void;
};

type Lookup = { file: File; profile: ProfileResponse };

const CUSTOM = "custom";

/**
 * "Add columns from another file" (M17): pick a second table, choose the key
 * pair (suggested by the backend, or by hand with a live score), and join.
 * Every count shown comes from the backend.
 */
export function JoinSection({ main, mainSheet, mainProfile, busy, onJoined }: Props) {
  const { t, locale } = useAppText();
  const [open, setOpen] = useState(false);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [suggestions, setSuggestions] = useState<JoinSuggestion[] | null>(null);
  const [choice, setChoice] = useState<string>("0");
  const [mainKey, setMainKey] = useState("");
  const [lookupKey, setLookupKey] = useState("");
  const [score, setScore] = useState<JoinSuggestion | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  // The lookup file the server may hold a table for, until a join takes it over.
  const lookupRef = useRef<File | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const id = useId();

  // Opening replaces the toggle button: move focus to the section title.
  useEffect(() => {
    if (open) titleRef.current?.focus();
  }, [open]);

  useEffect(
    () => () => {
      requestRef.current?.abort();
      if (lookupRef.current) forgetTable(lookupRef.current);
    },
    [],
  );

  const mainSide = { file: main, sheet: mainSheet };
  const isSurvey = sampleFor(main) === "survey";
  const disabled = busy || working !== null;

  function startRequest(): AbortController {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    return controller;
  }

  function fail(controller: AbortController, cause: unknown) {
    if (controller.signal.aborted) return;
    if (cause instanceof ApiError) {
      const repeated = duplicatesLine(t, cause.details);
      setError(errorText(t, cause.code, cause.message) + (repeated ? `\n${repeated}` : ""));
    } else setError(t.join.failed);
    setWorking(null);
  }

  function reset() {
    if (lookupRef.current) forgetTable(lookupRef.current);
    lookupRef.current = null;
    setLookup(null);
    setSuggestions(null);
    setChoice("0");
    setMainKey("");
    setLookupKey("");
    setScore(null);
    setError(null);
  }

  /** Profile the second file (one sheet), then ask for key suggestions. */
  async function pickLookup(file: File, sheet: string | null) {
    const controller = startRequest();
    if (lookupRef.current && lookupRef.current !== file) forgetTable(lookupRef.current);
    lookupRef.current = file;
    setError(null);
    setSuggestions(null);
    setScore(null);
    setWorking(fill(t.join.reading, { name: file.name }));
    try {
      const profile = await profileDataset(file, { sheet }, controller.signal);
      setLookup({ file, profile });
      const keys = await joinKeys(mainSide, { file, sheet: profile.sheet }, undefined, controller.signal);
      setSuggestions(keys.suggestions);
      setChoice(keys.suggestions.length > 0 ? "0" : CUSTOM);
      setMainKey("");
      setLookupKey("");
      setWorking(null);
    } catch (cause) {
      fail(controller, cause);
    }
  }

  async function pickCountries() {
    setWorking(fill(t.join.reading, { name: COUNTRIES_SAMPLE.url.split("/").pop() ?? "" }));
    try {
      const file = await loadSample(COUNTRIES_SAMPLE.url);
      rememberSample(file, COUNTRIES_SAMPLE.id);
      await pickLookup(file, null);
    } catch {
      setError(t.join.failed);
      setWorking(null);
    }
  }

  /** Live score of a pair chosen by hand. */
  async function scorePair(nextMain: string, nextLookup: string) {
    setMainKey(nextMain);
    setLookupKey(nextLookup);
    setScore(null);
    if (!lookup || !nextMain || !nextLookup) return;
    const controller = startRequest();
    setError(null);
    try {
      const keys = await joinKeys(
        mainSide,
        { file: lookup.file, sheet: lookup.profile.sheet },
        { mainKey: nextMain, lookupKey: nextLookup },
        controller.signal,
      );
      if (!controller.signal.aborted) setScore(keys.suggestions[0] ?? null);
    } catch (cause) {
      fail(controller, cause);
    }
  }

  const chosen: { mainKey: string; lookupKey: string } | null =
    choice === CUSTOM
      ? mainKey && lookupKey
        ? { mainKey, lookupKey }
        : null
      : suggestions?.[Number(choice)]
        ? { mainKey: suggestions[Number(choice)].main_key, lookupKey: suggestions[Number(choice)].lookup_key }
        : null;

  async function add() {
    if (!lookup || !chosen) return;
    const controller = startRequest();
    setError(null);
    setWorking(t.join.adding);
    const recipe: JoinRecipe = {
      main: mainSide,
      lookup: { file: lookup.file, sheet: lookup.profile.sheet },
      ...chosen,
    };
    try {
      const { file, profile } = await joinTables(recipe, controller.signal);
      // The join keeps the lookup table: do not forget it on unmount.
      lookupRef.current = null;
      setWorking(null);
      onJoined(file, profile, recipe);
    } catch (cause) {
      fail(controller, cause);
    }
  }

  if (!open) {
    return (
      <div className="mt-10">
        <button
          type="button"
          className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
          aria-expanded={false}
          aria-controls={`${id}-join`}
          disabled={busy}
          onClick={() => setOpen(true)}
        >
          {t.join.toggle}
        </button>
      </div>
    );
  }

  const selectClass = "mt-1 min-h-11 w-full max-w-xs border border-line bg-surface px-3 text-fg";

  return (
    <section id={`${id}-join`} aria-labelledby={`${id}-title`} className="mt-10 border border-line px-4 py-5" aria-busy={working !== null}>
      <h2 id={`${id}-title`} ref={titleRef} tabIndex={-1} className="text-lg font-semibold outline-none">
        {t.join.toggle}
      </h2>
      <p className="mt-2 max-w-2xl text-small text-fg-soft">{t.join.intro}</p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor={`${id}-file`} className={`btn-secondary cursor-pointer ${disabled ? "pointer-events-none opacity-50" : ""}`}>
          {t.join.chooseFile}
        </label>
        <input
          id={`${id}-file`}
          type="file"
          accept={ACCEPTED_FILES}
          className="sr-only"
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.files?.[0];
            if (next) void pickLookup(next, null);
            event.target.value = "";
          }}
        />
        {isSurvey && (
          <button
            type="button"
            className="btn-secondary disabled:cursor-not-allowed disabled:opacity-50"
            disabled={disabled}
            onClick={() => void pickCountries()}
          >
            {t.join.useCountries}
          </button>
        )}
      </div>
      {isSurvey && <p className="mt-2 text-small text-fg-mute">{t.join.countriesHint}</p>}

      {lookup && lookup.profile.sheets.length > 1 && (
        <div className="mt-4">
          <label htmlFor={`${id}-sheet`} className="block text-small text-fg-soft">
            {t.join.sheet}
          </label>
          <select
            id={`${id}-sheet`}
            value={lookup.profile.sheet ?? ""}
            disabled={disabled}
            onChange={(event) => void pickLookup(lookup.file, event.target.value)}
            className={selectClass}
          >
            {lookup.profile.sheets.map((sheet) => (
              <option key={sheet} value={sheet}>
                {sheet}
              </option>
            ))}
          </select>
        </div>
      )}

      {lookup && suggestions && (
        <fieldset className="mt-5">
          <legend className="font-medium">{t.join.suggestions}</legend>
          {suggestions.length === 0 && <p className="mt-2 text-small text-fg-soft">{t.join.noSuggestion}</p>}
          <div className="mt-2 space-y-2">
            {suggestions.map((s, index) => (
              <label key={`${s.main_key}|${s.lookup_key}`} className="flex min-h-11 items-center gap-3">
                <input
                  type="radio"
                  name={`${id}-pair`}
                  value={String(index)}
                  checked={choice === String(index)}
                  disabled={disabled}
                  onChange={() => setChoice(String(index))}
                />
                <span>{suggestionLabel(t, s, locale)}</span>
              </label>
            ))}
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="radio"
                name={`${id}-pair`}
                value={CUSTOM}
                checked={choice === CUSTOM}
                disabled={disabled}
                onChange={() => setChoice(CUSTOM)}
              />
              <span>{t.join.custom}</span>
            </label>
          </div>

          {choice === CUSTOM && (
            <div className="mt-3 flex flex-wrap gap-4">
              <div>
                <label htmlFor={`${id}-main-key`} className="block text-small text-fg-soft">
                  {t.join.mainKey}
                </label>
                <select
                  id={`${id}-main-key`}
                  value={mainKey}
                  disabled={disabled}
                  onChange={(event) => void scorePair(event.target.value, lookupKey)}
                  className={selectClass}
                >
                  <option value="">{t.join.choose}</option>
                  {mainProfile.columns.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor={`${id}-lookup-key`} className="block text-small text-fg-soft">
                  {fill(t.join.lookupKey, { name: lookup.file.name })}
                </label>
                <select
                  id={`${id}-lookup-key`}
                  value={lookupKey}
                  disabled={disabled}
                  onChange={(event) => void scorePair(mainKey, event.target.value)}
                  className={selectClass}
                >
                  <option value="">{t.join.choose}</option>
                  {lookup.profile.columns.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
          {choice === CUSTOM && score && (
            <p className="mt-2 text-small text-fg-soft" aria-live="polite">
              {suggestionLabel(t, score, locale)}
              {!score.lookup_unique && <span className="block text-warn">{t.join.notUnique}</span>}
            </p>
          )}
        </fieldset>
      )}

      <div aria-live="polite" className="mt-4 min-h-6">
        {working && <p className="text-fg-soft">{working}</p>}
        {error && (
          <p role="alert" className="whitespace-pre-line border border-warn/60 px-4 py-3 text-fg-soft">
            {error}
          </p>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-4">
        <button
          type="button"
          className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
          disabled={disabled || !lookup || !chosen}
          onClick={() => void add()}
        >
          {t.join.add}
        </button>
        <button
          type="button"
          className="link-quiet"
          onClick={() => {
            requestRef.current?.abort();
            setWorking(null);
            reset();
            setOpen(false);
          }}
        >
          {t.join.cancel}
        </button>
      </div>
    </section>
  );
}
