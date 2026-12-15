import type React from 'react';

type PiixPalProps = React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
  make?: string;
  scale?: string | number;
  box?: string;
  on?: string;
  do?: string;
  'fixed-scale'?: boolean | string;
};

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'piix-pal': PiixPalProps;
    }
  }
}

declare global {
  namespace JSX {
    interface IntrinsicElements {
      'piix-pal': PiixPalProps;
    }
  }
}

export {};
