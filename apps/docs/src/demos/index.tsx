import type { ComponentType } from 'react';
import type { DemoName } from '../../site.js';
import { AdminHierarchy } from './AdminHierarchy.js';
import { Architecture } from './Architecture.js';
import { DecisionExplorer } from './DecisionExplorer.js';
import { Hero } from './Hero.js';
import { ReactPreview } from './ReactPreview.js';
import { RequestFlow } from './RequestFlow.js';
import { RuleTester } from './RuleTester.js';
import { Snapshot } from './Snapshot.js';

export const demos: Record<DemoName, ComponentType> = {
  hero: Hero,
  architecture: Architecture,
  'request-flow': RequestFlow,
  'rule-tester': RuleTester,
  'decision-explorer': DecisionExplorer,
  'react-preview': ReactPreview,
  'admin-hierarchy': AdminHierarchy,
  snapshot: Snapshot,
};
