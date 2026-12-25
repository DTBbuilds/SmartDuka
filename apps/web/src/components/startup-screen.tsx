'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { connectionMonitor, ConnectionState, ConnectionStatus } from '@/lib/connection-monitor';
import { AppStartupScreen } from './app-startup-screen';

interface StartupScreenProps {
  onReady?: () => void;
  /** Legacy option retained for caller compatibility; no artificial delay. */
  minDisplayTime?: number;
}

export function StartupScreen({ onReady }: StartupScreenProps) {
  return <AppStartupScreen onReady={onReady} />;
}

/** Compact connection status indicator for use in navbar/header. */
export function ConnectionStatusIndicator({ className }: { className?: string }) {
  const [connectionState, setConnectionState] = useState<ConnectionState>({
    status: 'connecting',
    latency: null,
    lastChecked: null,
    errorMessage: null,
    retryCount: 0,
  });

  useEffect(() => {
    const unsubscribe = connectionMonitor.subscribe(setConnectionState);
    return unsubscribe;
  }, []);

  const getIndicatorColor = (status: ConnectionStatus) => {
    switch (status) {
      case 'connected':
        return 'bg-green-500';
      case 'slow':
        return 'bg-yellow-500';
      case 'connecting':
        return 'bg-orange-500 animate-pulse';
      case 'offline':
      case 'error':
        return 'bg-red-500';
      default:
        return 'bg-muted-foreground';
    }
  };

  // Only show if not connected
  if (connectionState.status === 'connected') {
    return null;
  }

  return (
    <div className={cn('flex items-center gap-2 text-xs', className)}>
      <div className={cn('h-2 w-2 rounded-full', getIndicatorColor(connectionState.status))} />
      <span className="text-muted-foreground">
        {connectionState.status === 'slow' && 'Slow connection'}
        {connectionState.status === 'connecting' && 'Connecting...'}
        {connectionState.status === 'offline' && 'Offline'}
        {connectionState.status === 'error' && 'Connection error'}
      </span>
    </div>
  );
}
