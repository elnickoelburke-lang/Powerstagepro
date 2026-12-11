/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * React Hook binding components cleanly to the PowerStage UMCF Engine,
 * Universal Device Interceptor & One System Stream
 */

import { useEffect, useState, useCallback } from 'react';
import type {
  DeviceInterceptorRule,
  DeviceMutationRequest,
  InterceptedDeviceRecord,
  UMCFState,
} from '../utils/umcf.types';
import {
  PowerStageUMCFEngine,
  sharedUmcfEngine,
} from '../utils/powerStageUmcfEngine';

export function usePowerStageUMCF(customEngine?: PowerStageUMCFEngine) {
  const engine = customEngine || sharedUmcfEngine;
  const [state, setState] = useState<UMCFState>(() => engine.getSnapshot());
  const [devices, setDevices] = useState<InterceptedDeviceRecord[]>(() =>
    engine.getInterceptedDevices()
  );
  const [interceptorRules, setInterceptorRules] = useState<DeviceInterceptorRule[]>(() =>
    engine.getInterceptorRules()
  );

  useEffect(() => {
    const syncInterceptorView = () => {
      setDevices(engine.getInterceptedDevices());
      setInterceptorRules(engine.getInterceptorRules());
    };
    const unsubState = engine.subscribeState((next) => {
      setState({ ...next });
    });
    const unsubP4 = engine.subscribe('P4_STATE', () => {
      setState({ ...engine.getSnapshot() });
    });
    const unsubInterceptors = engine.subscribeInterceptors(syncInterceptorView);
    return () => {
      unsubState();
      unsubP4();
      unsubInterceptors();
    };
  }, [engine]);

  // Intent Helper: Set Hardware Profile (Routes to Plane 1)
  const setPowerProfile = useCallback(
    (profile: 'PERFORMANCE' | 'BALANCED' | 'ECO') => {
      return engine.dispatch({
        source: 'P5_INTENT',
        target: 'P1_HARDWARE',
        priority: 'REALTIME',
        action: 'SET_POWER_PROFILE',
        correlationId: `hw-${Date.now().toString(36)}`,
        payload: profile,
      });
    },
    [engine]
  );

  // Intent Helper: Run Tool Pipeline (Routes to Plane 3)
  const runTool = useCallback(
    (toolId: string, params: Record<string, unknown> = {}) => {
      return engine.dispatch({
        source: 'P5_INTENT',
        target: 'P3_ORCHESTRATION',
        priority: 'SYNC',
        action: 'EXECUTE_TOOL_PIPELINE',
        correlationId: `tool-${toolId}-${Date.now().toString(36)}`,
        payload: { toolId, params },
      });
    },
    [engine]
  );

  // Device Mutation Helper: Apply authorized state/config change to any intercepted device
  const mutateDevice = useCallback(
    (req: DeviceMutationRequest) => engine.mutateInterceptedDevice(req),
    [engine]
  );

  const addInterceptorRule = useCallback(
    (input: {
      name: string;
      matchChannel?: string;
      matchPattern?: string;
      autoCommands: string[];
      setPowerProfile?: 'PERFORMANCE' | 'BALANCED' | 'ECO';
      enabled?: boolean;
    }) => engine.addInterceptorRule(input),
    [engine]
  );

  const toggleInterceptorRule = useCallback(
    (ruleId: string) => engine.toggleInterceptorRule(ruleId),
    [engine]
  );

  const removeInterceptorRule = useCallback(
    (ruleId: string) => engine.removeInterceptorRule(ruleId),
    [engine]
  );

  // Recovery Helper: Roll back unfinished edits
  const recoverUnfinishedEdits = useCallback(() => {
    const restored = engine.rollbackToLastStable();
    setState({ ...restored });
    return restored;
  }, [engine]);

  return {
    state,
    devices,
    interceptorRules,
    setPowerProfile,
    runTool,
    mutateDevice,
    addInterceptorRule,
    toggleInterceptorRule,
    removeInterceptorRule,
    recoverUnfinishedEdits,
    dispatchRaw: engine.dispatch.bind(engine),
  };
}
