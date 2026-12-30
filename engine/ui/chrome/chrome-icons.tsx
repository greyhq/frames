import type { ReactElement } from "react";

export function SunIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <circle cx="8" cy="8" r="2.8" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M8 1.8V3.2M8 12.8V14.2M1.8 8H3.2M12.8 8H14.2M3.6 3.6L4.6 4.6M11.4 11.4L12.4 12.4M12.4 3.6L11.4 4.6M4.6 11.4L3.6 12.4"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function MoonIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M12.8 9.9A5.2 5.2 0 0 1 6.1 3.2 5.5 5.5 0 1 0 12.8 9.9Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ContrastIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <circle cx="8" cy="8" r="5.3" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 2.7A5.3 5.3 0 0 1 8 13.3V2.7Z" fill="currentColor" />
    </svg>
  );
}

export function PageIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.75" y="3" width="5.25" height="10" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9" y="3" width="5.25" height="10" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

export function FinderIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.2 4.4A1.4 1.4 0 0 1 3.6 3h2.8l1.2 1.4h4.8a1.4 1.4 0 0 1 1.4 1.4v5.8a1.4 1.4 0 0 1-1.4 1.4H3.6a1.4 1.4 0 0 1-1.4-1.4V4.4Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M6.4 9.8 9.8 6.4M7.2 6.4h2.6V9"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function OpenProjectIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.2 4.4A1.4 1.4 0 0 1 3.6 3h2.8l1.2 1.4h4.8a1.4 1.4 0 0 1 1.4 1.4v5.8a1.4 1.4 0 0 1-1.4 1.4H3.6a1.4 1.4 0 0 1-1.4-1.4V4.4Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function UpdateIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M13 8a5 5 0 1 1-1.35-3.42" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M12.2 2.4v2.5H9.7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ZoomInIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.5 10.5 13.6 13.6M7.2 5.2v4M5.2 7.2h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function ZoomOutIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.5 10.5 13.6 13.6M5.2 7.2h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function ActualSizeIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="2.2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" />
    </svg>
  );
}

export function FitViewIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.8 5.6V3.6a.8.8 0 0 1 .8-.8h2M10.4 2.8h2a.8.8 0 0 1 .8.8v2M13.2 10.4v2a.8.8 0 0 1-.8.8h-2M5.6 13.2h-2a.8.8 0 0 1-.8-.8v-2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SelectChevrons(): ReactElement {
  return (
    <svg
      className="fr-title-chevron"
      width="10"
      height="13"
      viewBox="0 0 11 15"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path
        d="m1.8 5.2 3.7-3.5 3.7 3.5M1.8 9.8l3.7 3.5 3.7-3.5"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function NoteModeIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M3.2 3.6C3.2 2.94 3.74 2.4 4.4 2.4H11.6C12.26 2.4 12.8 2.94 12.8 3.6V9.6C12.8 10.26 12.26 10.8 11.6 10.8H6.6L3.6 13.4V10.8H4.4C3.74 10.8 3.2 10.26 3.2 9.6V3.6Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function InteractModeIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M4.2 2.4L12.6 8.2L8.6 9.1L6.4 13.2L4.2 2.4Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FitToolbarIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M2.5 6V3.5C2.5 2.95 2.95 2.5 3.5 2.5H6M10 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V6M13.5 10V12.5C13.5 13.05 13.05 13.5 12.5 13.5H10M6 13.5H3.5C2.95 13.5 2.5 13.05 2.5 12.5V10"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CloseSmallIcon(): ReactElement {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
      <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
