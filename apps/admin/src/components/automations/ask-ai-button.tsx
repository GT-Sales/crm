'use client';

import type { JSX, ReactNode } from 'react';
import { Button } from '@gt-sales/ui';
import { SparklesIcon } from 'lucide-react';

import { useOptionalAssistant } from '../ai/assistant-provider';

/** Opens Ask AI, where it may make automations; shows nothing where it may not. */
export function AskAiButton({ children }: { children: ReactNode }): JSX.Element | null {
  const assistant = useOptionalAssistant();
  const can =
    assistant?.capabilities.status === 'ready' &&
    assistant.capabilities.data.available &&
    assistant.capabilities.data.automationAuthoring === true;
  if (!can) return null;
  return (
    <Button type="button" variant="outline" onClick={() => assistant.open()}>
      <SparklesIcon aria-hidden="true" />
      {children}
    </Button>
  );
}
