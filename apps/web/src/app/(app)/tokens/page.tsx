import type { Metadata } from 'next';
import { TokensView } from '@/components/tokens/tokens-view';

export const metadata: Metadata = { title: 'Tokens MCP' };

// Session specific data (token list, role): fetched client-side (R2). Admin-only actions are
// hidden for MEMBER in the UI and enforced by the API (R4).
export default function TokensPage() {
  return <TokensView />;
}
