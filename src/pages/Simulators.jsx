import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, Crosshair, Gauge, Orbit, Scan } from 'lucide-react';
import TurretSimPanel from '../components/sim/TurretSimPanel';
import ShootingSimPanel from '../components/sim/ShootingSimPanel';
import CollectorSimPanel from '../components/sim/CollectorSimPanel';
import FollowerTunePanel from '../components/sim/FollowerTunePanel';
import { TooltipProvider } from '../components/ui/tooltip';

export default function Simulators() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('turret');

  return (
    <TooltipProvider delayDuration={150}>
    <div className="h-screen bg-background flex flex-col overflow-hidden">
      <header className="flex items-center gap-4 px-5 h-14 border-b border-border shrink-0 pl-12">
        <button
          type="button"
          onClick={() => navigate('/home')}
          className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="text-sm font-medium">Home</span>
        </button>
        <h1 className="text-sm font-semibold text-foreground">Simulators</h1>
        <div className="flex gap-1 bg-secondary/40 rounded-lg p-1 ml-2">
          <button
            type="button"
            onClick={() => setTab('turret')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
              tab === 'turret' ? 'bg-card text-foreground shadow' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Orbit className="w-3.5 h-3.5" />
            Turret
          </button>
          <button
            type="button"
            onClick={() => setTab('shooting')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
              tab === 'shooting' ? 'bg-card text-foreground shadow' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            Shooting
          </button>
          <button
            type="button"
            onClick={() => setTab('collector')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
              tab === 'collector' ? 'bg-card text-foreground shadow' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Scan className="w-3.5 h-3.5" />
            Ball Collection
          </button>
          <button
            type="button"
            onClick={() => setTab('follower')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
              tab === 'follower' ? 'bg-card text-foreground shadow' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Gauge className="w-3.5 h-3.5" />
            Follower Tune
          </button>
        </div>
      </header>
      <main className="flex-1 min-h-0 p-4 flex flex-col">
        {tab === 'turret' ? <TurretSimPanel />
          : tab === 'shooting' ? <ShootingSimPanel />
          : tab === 'collector' ? <CollectorSimPanel />
          : <FollowerTunePanel />}
      </main>
    </div>
    </TooltipProvider>
  );
}
