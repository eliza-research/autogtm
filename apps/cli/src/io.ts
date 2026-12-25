export interface CliIo {
  readonly writeOut: (text: string) => void;
  readonly writeErr: (text: string) => void;
}

export const defaultCliIo: CliIo = {
  writeOut: (text: string) => {
    process.stdout.write(text);
  },
  writeErr: (text: string) => {
    process.stderr.write(text);
  },
};
