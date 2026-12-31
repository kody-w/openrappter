import { css } from 'lit';

/** An iPhone or iPad enlarges the page when somebody taps a field whose letters are smaller than 16 pixels, and leaves it so. */
export const fields = css`
  @media (pointer: coarse) { input, textarea, select { font-size: max(16px, 1rem) !important; } }
`;
