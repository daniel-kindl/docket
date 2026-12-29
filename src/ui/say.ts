// What the frame says after a change, with a link to its subject, until another page opens.
import { createContext } from 'react';

export const SayContext = createContext<(text: string, href: string) => void>(() => undefined);
