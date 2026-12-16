/**
 * DesignForge AI — Comprehensive Roadmap Milestones Verification Suite
 * Conforms to Roadmap Milestones 1 through 6 (Q1–Q3 2027)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createInitialDocument, createNode } from '../src/engine/document.js';
import { DesignSystemRegistry } from '../src/engine/design_system/registry.js';
import { MultiBrandThemingEngine, STANDARD_BRAND_THEMES } from '../src/engine/design_system/multi_brand_theming.js';
import { GitSyncManager } from '../src/engine/design_system/git_sync_manager.js';
import { MicroInteractionTimelineEditor, solveCubicBezier, EASING_PRESETS } from '../src/engine/timeline_editor.js';
import { SpatialVoiceManager } from '../src/collab/spatial_voice_manager.js';
import { EdgeInferenceEngine } from '../src/ai/edge_inference.js';
import { SwiftUICompiler } from '../src/compiler/swiftui_compiler.js';
import { JetpackComposeCompiler } from '../src/compiler/compose_compiler.js';

describe('DesignForge AI — Roadmap Milestones Implementation Verification', () => {

  // --- Milestone 1: Multi-Brand Theming Engine ---
  describe('Milestone 1: Design System Multi-Brand Theming Engine', () => {
    it('initializes standard brand themes and allows custom brand registration', () => {
      const registry = new DesignSystemRegistry();
      const themeEngine = new MultiBrandThemingEngine(registry);

      const brands = themeEngine.getAvailableBrands();
      assert.ok(brands.length >= 4, 'Should contain at least 4 default brand themes');
      assert.ok(brands.some(b => b.name === 'B2B Enterprise Dark'));
      assert.ok(brands.some(b => b.name === 'B2C Consumer Light'));
      assert.ok(brands.some(b => b.name === 'High-Contrast Accessibility'));

      // Register custom
      const custom = themeEngine.registerBrandTheme('HEALTHCARE', {
        name: 'Healthcare Minimal Clean',
        tokens: {
          'color.bg.canvas': '#f0fdf4',
          'color.brand.primary': '#16a34a'
        }
      });
      assert.equal(custom.name, 'Healthcare Minimal Clean');
      assert.equal(themeEngine.getAvailableBrands().some(b => b.key === 'HEALTHCARE'), true);
    });

    it('sets frame-level variable modes and applies brand themes to node hierarchy', () => {
      const registry = new DesignSystemRegistry();
      const themeEngine = new MultiBrandThemingEngine(registry);

      const rootFrame = createNode('frame', {
        name: 'Dashboard Frame',
        transform: { x: 50, y: 50, width: 1440, height: 900 },
        style: {
          fills: [{ type: 'solid', color: '#111827' }],
          cornerRadius: 4
        }
      });

      themeEngine.setFrameVariableMode(rootFrame, 'brand_collection', 'mode_dark');
      assert.equal(rootFrame.variableModes['brand_collection'], 'mode_dark');

      const branded = themeEngine.applyBrandToFrameHierarchy(rootFrame, STANDARD_BRAND_THEMES.B2C_LIGHT);
      assert.ok(branded.name.includes('[B2C Consumer Light]'));
      assert.equal(branded.style.fills[0].color, '#ffffff');
      assert.equal(branded.style.cornerRadius, 14);
    });

    it('generates multi-brand matrix artboards side-by-side with gutter spacing', () => {
      const registry = new DesignSystemRegistry();
      const themeEngine = new MultiBrandThemingEngine(registry);

      const sourceFrame = createNode('frame', {
        name: 'Analytics Card',
        transform: { x: 100, y: 100, width: 800, height: 600 },
        style: { fills: [{ type: 'solid', color: '#000000' }] }
      });

      const matrix = themeEngine.generateMultiBrandMatrix(sourceFrame, ['B2B_DARK', 'B2C_LIGHT', 'HIGH_CONTRAST']);
      assert.equal(matrix.generatedCount, 3);
      assert.equal(matrix.matrixFrames.length, 3);
      assert.ok(matrix.matrixFrames[1].frame.transform.x > matrix.matrixFrames[0].frame.transform.x);
    });

    it('exports brand tokens to CSS Custom Properties', () => {
      const registry = new DesignSystemRegistry();
      const themeEngine = new MultiBrandThemingEngine(registry);
      const css = themeEngine.exportBrandCssTokens('B2B_DARK');
      assert.ok(css.includes(':root[data-brand="theme_b2b_dark"]'));
      assert.ok(css.includes('--color-bg-canvas: #0f172a;'));
    });
  });

  // --- Milestone 2: Bidirectional Component Sync via Git / NPM ---
  describe('Milestone 2: Bidirectional Component Synchronization via Git / NPM', () => {
    it('generates DTCG tokens.json and theme.css artifacts for remote Git repo', () => {
      const registry = new DesignSystemRegistry();
      registry.registerToken('color.brand.primary', '#2563eb', 'color', 'color', 'semantic');
      const gitSync = new GitSyncManager(registry, { repo: 'github.com/mycorp/design-system' });

      const tokensJson = gitSync.generateTokensJsonArtifact();
      assert.ok(tokensJson.includes('color.brand.primary'));

      const themeCss = gitSync.generateThemeCssArtifact();
      assert.ok(themeCss.includes('--color-brand-primary: #2563eb;'));
    });

    it('creates structured Pull Request commit payload with diff metrics', () => {
      const registry = new DesignSystemRegistry();
      registry.registerToken('color.primary', '#3b82f6', 'color', 'color', 'semantic');
      const gitSync = new GitSyncManager(registry);

      const pr = gitSync.createPullRequestPayload('v1.2.0', 'Add primary token');
      assert.ok(pr.targetBranch.startsWith('designforge/tokens-v1.2.0-'));
      assert.equal(pr.files.length, 2);
      assert.equal(pr.files[0].path, 'tokens/tokens.json');
      assert.equal(pr.files[1].path, 'styles/theme.css');
      assert.equal(gitSync.syncHistory.length, 1);
    });

    it('computes token diff and applies upstream Git updates into local registry', () => {
      const registry = new DesignSystemRegistry();
      registry.registerToken('button.bg', '#2563eb', 'color', 'color', 'component');
      const gitSync = new GitSyncManager(registry);

      const upstreamTokens = {
        'button.bg': { $value: '#1d4ed8', $type: 'color' },
        'badge.bg': { $value: '#f59e0b', $type: 'color' }
      };

      const diff = gitSync.computeTokenDiff(upstreamTokens);
      assert.equal(diff.hasChanges, true);
      assert.equal(diff.added.length, 1);
      assert.equal(diff.modified.length, 1);

      const syncResult = gitSync.applyUpstreamTokens(upstreamTokens);
      assert.equal(syncResult.success, true);
      assert.equal(syncResult.updatedCount, 2);

      const updatedToken = registry.getAllTokens().find(t => t.name === 'button.bg');
      assert.equal(updatedToken.value, '#1d4ed8');
    });
  });

  // --- Milestone 3: Micro-Interaction Timeline Editor ---
  describe('Milestone 3: Advanced Micro-Interaction Timeline Editor', () => {
    it('solves cubic bezier curves accurately across standard easing presets', () => {
      const easeVal0 = solveCubicBezier(0, EASING_PRESETS.EASE);
      const easeVal1 = solveCubicBezier(1, EASING_PRESETS.EASE);
      const easeMid = solveCubicBezier(0.5, EASING_PRESETS.EASE);

      assert.equal(easeVal0, 0);
      assert.equal(easeVal1, 1);
      assert.ok(easeMid > 0.4 && easeMid < 0.9);
    });

    it('adds keyframes and interpolates properties smoothly across time', () => {
      const timeline = new MicroInteractionTimelineEditor({ durationMs: 400 });
      timeline.addKeyframe('node_1', 'transform.x', 0, 100);
      timeline.addKeyframe('node_1', 'transform.x', 400, 500);

      const valStart = timeline.evaluatePropertyAtTime('node_1', 'transform.x', 0);
      const valMid = timeline.evaluatePropertyAtTime('node_1', 'transform.x', 200);
      const valEnd = timeline.evaluatePropertyAtTime('node_1', 'transform.x', 400);

      assert.equal(valStart, 100);
      assert.ok(valMid > 100 && valMid < 500);
      assert.equal(valEnd, 500);
    });

    it('computes layer morphing deltas for smart animate between frames', () => {
      const timeline = new MicroInteractionTimelineEditor();

      const frameA = createNode('frame', {
        name: 'Screen A',
        children: [
          createNode('rect', { name: 'Card', transform: { x: 50, y: 50, width: 200, height: 150 } })
        ]
      });

      const frameB = createNode('frame', {
        name: 'Screen B',
        children: [
          createNode('rect', { name: 'Card', transform: { x: 300, y: 150, width: 400, height: 300 } })
        ]
      });

      const morph = timeline.computeSmartAnimateMorphDeltas(frameA, frameB);
      assert.equal(morph.matchedCount, 1);
      assert.equal(morph.matches[0].deltas.dx, 250);
      assert.equal(morph.matches[0].deltas.dy, 100);
      assert.equal(morph.matches[0].deltas.dw, 200);
    });

    it('exports timeline tracks to CSS keyframes and Framer Motion transitions', () => {
      const timeline = new MicroInteractionTimelineEditor({ durationMs: 300 });
      timeline.addKeyframe('card_node', 'transform.x', 0, 0);
      timeline.addKeyframe('card_node', 'transform.x', 300, 200);

      const css = timeline.exportToCssKeyframes('slide-in');
      assert.ok(css.includes('@keyframes slide-in'));
      assert.ok(css.includes('0%'));
      assert.ok(css.includes('100%'));

      const motion = timeline.exportToFramerMotion('card_node');
      assert.equal(motion.transition.duration, 0.3);
      assert.equal(motion.initial.x, 0);
      assert.equal(motion.animate.x, 200);
    });
  });

  // --- Milestone 4: Spatial Audio & Voice Halos ---
  describe('Milestone 4: Multi-User Collaborative Voice & Audio Spatial Cursors', () => {
    it('calculates Euclidean distance, volume attenuation, and stereo panning', () => {
      const voiceMgr = new SpatialVoiceManager({ userId: 'user_alice' });
      voiceMgr.updateLocalPosition(100, 100);

      // Peer at exact same position -> maximum volume, center pan
      const closeSpatial = voiceMgr.computeSpatialParameters(100, 100, 100, 100);
      assert.equal(closeSpatial.distance, 0);
      assert.equal(closeSpatial.volume, 1.0);
      assert.equal(closeSpatial.pan, 0.0);

      // Peer to the right -> panned right
      const rightSpatial = voiceMgr.computeSpatialParameters(100, 100, 700, 100);
      assert.equal(rightSpatial.distance, 600);
      assert.ok(rightSpatial.volume < 1.0 && rightSpatial.volume > 0.5);
      assert.equal(rightSpatial.pan, 0.5);
    });

    it('calculates dynamic talking halos for active speaking participants', () => {
      const voiceMgr = new SpatialVoiceManager();
      voiceMgr.updatePeerCursor('peer_bob', 400, 400);

      // Not speaking
      const silentHalo = voiceMgr.calculateTalkingHaloStyle('peer_bob');
      assert.equal(silentHalo.active, false);

      // Speaking
      voiceMgr.setPeerSpeaking('peer_bob', true, 90);
      const speakingHalo = voiceMgr.calculateTalkingHaloStyle('peer_bob');
      assert.equal(speakingHalo.active, true);
      assert.ok(speakingHalo.radiusPx > 24);
      assert.ok(speakingHalo.opacity > 0.5);
    });
  });

  // --- Milestone 5: Local Edge AI Inference ---
  describe('Milestone 5: Local Edge AI Inference (WebGPU / WASM)', () => {
    it('initializes edge inference engine and reports hardware acceleration mode', async () => {
      const edge = new EdgeInferenceEngine();
      const status = await edge.initialize();
      assert.equal(status.status, 'ready');
      assert.ok(['webgpu', 'wasm', 'wasm_simd', 'cpu_fallback'].includes(status.accelerationMode));
    });

    it('performs local semantic vector token matching with cosine similarity', async () => {
      const edge = new EdgeInferenceEngine();
      await edge.initialize();

      const tokens = [
        { name: 'blue-500', value: '#3b82f6' },
        { name: 'red-500', value: '#ef4444' },
        { name: 'emerald-500', value: '#10b981' }
      ];

      // Target color: light blue '#60a5fa' should match 'blue-500'
      const match = edge.matchSemanticTokenLocally('#60a5fa', tokens);
      assert.equal(match.matchedToken.name, 'blue-500');
      assert.ok(match.confidenceScore > 0.9);
      assert.ok(match.durationMs >= 0);
    });

    it('synthesizes complete artboard schema locally with zero cloud API latency', async () => {
      const edge = new EdgeInferenceEngine();
      await edge.initialize();

      const schema = edge.generateEdgeLayoutSchema('Generate executive financial transaction dashboard');
      assert.equal(schema.layoutType, 'dashboard');
      assert.equal(schema.schema.width, 1440);
      assert.ok(schema.schema.sections.some(s => s.name === 'TopBar'));
      assert.ok(schema.schema.sections.some(s => s.name === 'ThroughputChart'));
      assert.ok(schema.inferenceTimeMs < 15);
    });
  });

  // --- Milestone 6: Native iOS & Android Compilers ---
  describe('Milestone 6: Native iOS (SwiftUI) & Android (Jetpack Compose) Compilers', () => {
    it('compiles canvas document into native Swift / SwiftUI views', () => {
      const doc = createInitialDocument('Mobile App Spec');
      const root = doc.pages[0].children[0];

      const compiler = new SwiftUICompiler(doc);
      const result = compiler.compile();

      assert.equal(result.success, true);
      assert.equal(result.target, 'swiftui-ios');
      assert.ok(result.files['DesignTokens.swift']);
      assert.ok(result.files['Color+Hex.swift']);
      assert.ok(result.files['DesignForgeApp.swift']);

      // Check SwiftUI syntax
      const artboardFile = Object.keys(result.files).find(k => k.endsWith('View.swift'));
      const code = result.files[artboardFile];
      assert.ok(code.includes('import SwiftUI'));
      assert.ok(code.includes('public struct'));
      assert.ok(code.includes('var body: some View'));
    });

    it('compiles canvas document into native Kotlin / Jetpack Compose composables', () => {
      const doc = createInitialDocument('Android App Spec');

      const compiler = new JetpackComposeCompiler(doc, { packageName: 'com.example.app' });
      const result = compiler.compile();

      assert.equal(result.success, true);
      assert.equal(result.target, 'jetpack-compose-android');
      assert.ok(result.files['ThemeTokens.kt']);

      // Check Compose syntax
      const screenFile = Object.keys(result.files).find(k => k.endsWith('Screen.kt'));
      const code = result.files[screenFile];
      assert.ok(code.includes('package com.example.app'));
      assert.ok(code.includes('import androidx.compose'));
      assert.ok(code.includes('@Composable'));
      assert.ok(code.includes('@Preview'));
    });
  });

});
