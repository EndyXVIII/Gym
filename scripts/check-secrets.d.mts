export interface Finding {
  rule: string;
  line: number;
  excerpt: string;
}
export function findSecrets(text: string, file: string, opts?: { dist?: boolean }): Finding[];
export function mask(value: string): string;
