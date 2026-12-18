// The Identity group (spec section 2.5, option 1, D41). It sets the name, the
// locale with its Advanced time zone and location, the group, the status of the user
// list, the tags, the color and the notes, and the start pages under "On launch"
// (organisation spec 2.12). It holds the Google services toggle (default off, D24) and
// the Hide extensions toggle.

import { useId } from "react";
import type { GroupRecord, Locale, StatusRecord, TagRef } from "../../api/types.ts";
import { LocalePicker } from "../../components/LocalePicker.tsx";
import { Field, FieldGroup, Switch } from "../../ui/controls.tsx";
import { Dot, Section, SettingList, SettingRow } from "../../ui/layout.tsx";
import { ProfileColorField } from "./ProfileColorField.tsx";
import type { ProxyExit } from "./region.ts";
import { RegionSection } from "./RegionSection.tsx";
import { StartPagesField } from "./StartPagesField.tsx";
import { MAX_TAGS, TagPicker } from "./TagPicker.tsx";
import type { GroupProps } from "./types.ts";

export const NOTES_LIMIT = 10_000;

export interface IdentityGroupProps extends GroupProps {
  groups: GroupRecord[];
  isEdit: boolean;
  autoColor: string;
  localeId: string | null;
  locale: Locale | null;
  exit: ProxyExit;
  statuses: StatusRecord[];
  tags: TagRef[];
  onCreateTag(name: string): Promise<TagRef>;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function IdentityGroup(props: IdentityGroupProps) {
  const { draft, patch, groups, isEdit, autoColor, localeId, locale } = props;
  return (
    <>
      <Section title="Identity">
        <Field label="Name">
          <input
            aria-label="Profile name"
            value={draft.name}
            autoFocus={!isEdit}
            placeholder="Shop-US-01"
            onChange={(event) => patch({ name: event.target.value })}
          />
        </Field>
        <FieldGroup label="Locale" hint="The main setting of the profile. It sets the language and the region.">
          <LocalePicker
            value={localeId}
            onChange={(id) => patch({ options: { ...draft.options, locale: id } })}
          />
        </FieldGroup>
        {locale ? <LocaleFacts locale={locale} /> : null}
        <RegionSection draft={draft} patch={patch} locale={locale} exit={props.exit} />
        <div className="grid-2">
          <Field label="Group">
            <select
              aria-label="Profile group"
              value={draft.groupId ?? ""}
              onChange={(event) =>
                patch({ groupId: event.target.value === "" ? null : event.target.value })
              }
            >
              <option value="">No group</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <span className="status-select">
              <Dot color={props.statuses.find((status) => status.id === draft.status)?.color ?? "var(--ink-3)"} />
              <select
                aria-label="Profile status"
                value={draft.status}
                onChange={(event) => patch({ status: event.target.value })}
              >
                {props.statuses.map((status) => (
                  <option key={status.id} value={status.id}>
                    {status.name}
                  </option>
                ))}
              </select>
            </span>
          </Field>
        </div>
        <FieldGroup label="Tags" hint={`Up to ${MAX_TAGS}. Type a new name and press Enter to create it.`}>
          <TagPicker
            value={draft.tags}
            tags={props.tags}
            onChange={(tags) => patch({ tags })}
            onCreate={props.onCreateTag}
          />
        </FieldGroup>
        <ProfileColorField
          color={draft.color}
          autoColor={autoColor}
          onChange={(color) => patch({ color })}
        />
        <NotesField value={draft.notes} onChange={(notes) => patch({ notes })} />
      </Section>

      <Section title="On launch">
        <StartPagesField
          value={draft.options.startPages}
          onChange={(startPages) => patch({ options: { ...draft.options, startPages } })}
        />
      </Section>

      <Section title="Privacy">
        <SettingList>
          <SettingRow
            label="Google services"
            description="Off: no Chrome sync, telemetry or background calls to Google. Gmail and Google sign-in on websites still work."
          >
            <Switch
              label="Google services"
              checked={draft.options.googleServices}
              onChange={(next) => patch({ options: { ...draft.options, googleServices: next } })}
            />
          </SettingRow>
          <SettingRow
            label="Hide extensions"
            description="Websites cannot detect your installed extensions. The extensions keep working."
          >
            <Switch
              label="Hide extensions"
              checked={draft.options.hideExtensions}
              onChange={(next) => patch({ options: { ...draft.options, hideExtensions: next } })}
            />
          </SettingRow>
          <SettingRow
            label="Save and fill passwords and forms"
            description="Off: the browser does not offer to save and does not fill passwords, addresses or cards. A change applies at the next launch."
          >
            <Switch
              label="Save and fill passwords and forms"
              checked={draft.options.formFill}
              onChange={(next) => patch({ options: { ...draft.options, formFill: next } })}
            />
          </SettingRow>
        </SettingList>
      </Section>
    </>
  );
}

function NotesField({ value, onChange }: { value: string; onChange(next: string): void }) {
  const counterId = useId();
  const over = value.length > NOTES_LIMIT;
  return (
    <Field label="Notes" hint="Do not keep passwords here.">
      <textarea
        aria-label="Profile notes"
        aria-invalid={over}
        aria-describedby={counterId}
        rows={3}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <span id={counterId} className="notes-counter" data-over={over ? "" : undefined}>
        {`${value.length.toLocaleString("en-US")} / ${NOTES_LIMIT.toLocaleString("en-US")}`}
      </span>
    </Field>
  );
}

function LocaleFacts({ locale }: { locale: Locale }) {
  return (
    <dl className="locale-facts" aria-label="What the locale sets">
      <div>
        <dt>Languages</dt>
        <dd className="mono">{locale.languages.join(", ")}</dd>
      </div>
      <div>
        <dt>Time zone</dt>
        <dd className="mono">{locale.timezone}</dd>
      </div>
      <div>
        <dt>Week starts on</dt>
        <dd>{WEEKDAYS[locale.firstDayOfWeek]}</dd>
      </div>
    </dl>
  );
}
