export interface ElicitationOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly command?: string;
}

export interface ElicitationPromptSpec {
  readonly id: string;
  readonly mode: "form" | "url";
  readonly message: string;
  readonly multiSelect?: boolean;
  readonly allowOther?: boolean;
  readonly options?: readonly ElicitationOption[];
  readonly url?: string;
  readonly applyCommandTemplate?: string;
}
