import { AxiosError } from 'axios';
import { ApiError, api } from '@/lib/api';

function filenameFrom(disposition: unknown): string {
  const header = typeof disposition === 'string' ? disposition : '';
  const match = /filename="([^"]+)"/.exec(header);
  return match?.[1] || 'relatorio.html';
}

async function errorFromBlob(error: AxiosError): Promise<ApiError | null> {
  const data = error.response?.data;
  if (!(data instanceof Blob)) return null;
  const text = await data.text();
  try {
    const json = JSON.parse(text) as { error?: unknown };
    return new ApiError(
      typeof json.error === 'string' ? json.error : 'Não foi possível emitir o relatório',
      error.response?.status ?? 0,
    );
  } catch {
    return null;
  }
}

/** Downloads the HTML report returned by the API (cookie session). */
export async function downloadMetricsReport(url: string): Promise<void> {
  try {
    const res = await api.get<Blob>(url, {
      responseType: 'blob',
      headers: { Accept: 'text/html' },
    });
    const filename = filenameFrom(res.headers['content-disposition']);
    const blob = new Blob([res.data], { type: 'text/html;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(objectUrl);
  } catch (error) {
    if (error instanceof AxiosError) {
      const parsed = await errorFromBlob(error);
      if (parsed) throw parsed;
    }
    throw error;
  }
}
