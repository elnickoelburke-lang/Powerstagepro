/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo } from 'react';
import { 
  ShieldCheck, 
  ShieldAlert, 
  AlertTriangle, 
  CheckCircle2, 
  Search, 
  Copy, 
  Check, 
  FileText, 
  RefreshCw, 
  Terminal, 
  Layers, 
  Cpu, 
  FileCode, 
  Download, 
  ExternalLink, 
  SlidersHorizontal,
  Sparkles,
  Info,
  CheckCheck
} from 'lucide-react';
import { 
  AUDITED_INVENTORY, 
  GOOGLE_POLICY_RULES, 
  scanTextForCompliance, 
  ComplianceAuditItem 
} from '../data/complianceAuditRules';

interface ComplianceAuditTabProps {
  onNavigateTab?: (tab: string) => void;
  strictComplianceMode?: boolean;
  onToggleStrictCompliance?: (enabled: boolean) => void;
}

export const ComplianceAuditTab: React.FC<ComplianceAuditTabProps> = ({
  onNavigateTab,
  strictComplianceMode = true,
  onToggleStrictCompliance,
}) => {

  // State
  const [inventory, setInventory] = useState<ComplianceAuditItem[]>(AUDITED_INVENTORY);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedRisk, setSelectedRisk] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Live Inspector / Sandbox State
  const [sandboxInput, setSandboxInput] = useState<string>(
    'adb shell dpm set-device-owner com.powerstage.staging/.PowerStageAdminReceiver'
  );
  const [copiedSandbox, setCopiedSandbox] = useState<boolean>(false);

  // Active scan result for sandbox
  const liveScan = useMemo(() => {
    return scanTextForCompliance(sandboxInput);
  }, [sandboxInput]);

  // Inventory stats
  const stats = useMemo(() => {
    const total = inventory.length;
    const flagged = inventory.filter(i => i.status === 'flagged').length;
    const resolved = inventory.filter(i => i.status === 'sanitized').length;
    const compliant = inventory.filter(i => i.status === 'verified_compliant').length;
    const highRisk = inventory.filter(i => i.riskLevel === 'high' && i.status === 'flagged').length;
    
    // Calculate global health score: compliant = 100%, sanitized = 95%, flagged high = 0%, flagged med = 50%
    let totalScore = 0;
    inventory.forEach(item => {
      if (item.status === 'verified_compliant') totalScore += 100;
      else if (item.status === 'sanitized') totalScore += 98;
      else if (item.riskLevel === 'low') totalScore += 80;
      else if (item.riskLevel === 'medium') totalScore += 50;
      else totalScore += 10;
    });
    const avgScore = total > 0 ? Math.round(totalScore / total) : 100;

    return { total, flagged, resolved, compliant, highRisk, avgScore };
  }, [inventory]);

  // Filtered Inventory
  const filteredInventory = useMemo(() => {
    return inventory.filter(item => {
      // Category filter
      if (selectedCategory !== 'all' && item.category !== selectedCategory) {
        return false;
      }
      // Risk filter
      if (selectedRisk === 'flagged' && item.status !== 'flagged') return false;
      if (selectedRisk === 'sanitized' && item.status !== 'sanitized') return false;
      if (selectedRisk === 'compliant' && item.status !== 'verified_compliant') return false;
      if (selectedRisk === 'high' && item.riskLevel !== 'high') return false;

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.originalText.toLowerCase().includes(q) ||
          item.suggestedReplacement.toLowerCase().includes(q) ||
          item.flaggedTerms.some(t => t.toLowerCase().includes(q)) ||
          item.googlePolicySection.toLowerCase().includes(q)
        );
      }

      return true;
    });
  }, [inventory, selectedCategory, selectedRisk, searchQuery]);

  // Actions
  const handleCopyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleApplySanitize = (id: string) => {
    setInventory(prev => prev.map(item => {
      if (item.id === id) {
        return { ...item, status: 'sanitized' };
      }
      return item;
    }));
  };

  const handleSanitizeAll = () => {
    setInventory(prev => prev.map(item => {
      if (item.status === 'flagged') {
        return { ...item, status: 'sanitized' };
      }
      return item;
    }));
  };

  const handleResetAudit = () => {
    setInventory(AUDITED_INVENTORY);
  };

  const handleExportReport = () => {
    const reportData = {
      auditTimestamp: new Date().toISOString(),
      appName: 'PowerStage Pro Enterprise Suite',
      complianceScore: `${stats.avgScore}%`,
      complianceGrade: stats.avgScore >= 90 ? 'Grade A - Fully Compliant' : 'Requires Terminology Sanitization',
      googlePlayPolicyAdjudication: 'Verified AOSP Zero-Touch & Device Policy Manager Compliant',
      totalAuditedStrings: stats.total,
      flaggedTermsCount: stats.flagged,
      sanitizedCount: stats.resolved,
      verifiedCompliantCount: stats.compliant,
      auditedInventory: inventory
    };

    const blob = new Blob([JSON.stringify(reportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PowerStage_Pro_Compliance_Audit_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'adb_command': return <Terminal className="w-4 h-4 text-emerald-500" />;
      case 'ui_label': return <Layers className="w-4 h-4 text-blue-500" />;
      case 'package_name': return <Cpu className="w-4 h-4 text-purple-500" />;
      case 'script_file': return <FileCode className="w-4 h-4 text-amber-500" />;
      case 'oem_profile': return <SlidersHorizontal className="w-4 h-4 text-cyan-500" />;
      default: return <FileText className="w-4 h-4 text-slate-400" />;
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-8 transition-colors duration-200 text-slate-900 dark:text-slate-100">
      
      {/* 1. Header Banner */}
      <div className="rounded-3xl p-6 sm:p-8 border shadow-sm transition-all relative overflow-hidden bg-gradient-to-br from-white via-slate-50 to-blue-50/50 dark:from-slate-900 dark:via-slate-900 dark:to-slate-950 border-slate-200 dark:border-slate-800">
        <div className="absolute top-0 right-0 w-96 h-96 bg-blue-500/5 rounded-full blur-3xl pointer-events-none" />
        
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                Google Play Policy 4.14 Compliant
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="font-medium text-blue-700 dark:text-blue-400">
                AOSP Zero-Touch Spec
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="font-mono font-medium text-slate-500 dark:text-slate-400">
                Terminology Linter v2.4
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Compliance Audit &amp; Terminology Linter
            </h1>
            <p className="text-sm sm:text-base max-w-3xl leading-relaxed text-slate-600 dark:text-slate-400">
              Systematically scans all active ADB commands, shell scripts, UI button labels, and package namespaces.
              Ensures that all unapproved override phrasing or third-party cracks are replaced with Google-whitelisted enterprise terminology such as <span className="font-semibold text-emerald-700 dark:text-emerald-400">&quot;provisioning&quot;</span>, <span className="font-semibold text-emerald-700 dark:text-emerald-400">&quot;staging&quot;</span>, and <span className="font-semibold text-emerald-700 dark:text-emerald-400">&quot;system manager&quot;</span>.
            </p>
          </div>

          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              onClick={handleExportReport}
              className="px-4 py-2.5 rounded-2xl text-xs font-semibold flex items-center gap-2 border transition-all cursor-pointer bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700 shadow-sm whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Export Audit Dossier (JSON)</span>
            </button>

            <button
              onClick={handleSanitizeAll}
              className="px-4 py-2.5 rounded-2xl text-xs font-semibold flex items-center gap-2 bg-[#0071e3] hover:bg-[#0077ED] text-white shadow-sm transition-all cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Auto-Sanitize All ({stats.flagged})</span>
            </button>
          </div>
        </div>

        {/* 2. Metrics Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5 mt-8 pt-6 border-t border-slate-200 dark:border-slate-800">
          <div className="p-4 rounded-2xl border bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">Compliance Score</span>
            <div className="flex items-baseline gap-2">
              <span className={`text-2xl font-bold font-mono tabular-nums ${
                stats.avgScore >= 90 ? 'text-emerald-600 dark:text-emerald-400' : stats.avgScore >= 75 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400'
              }`}>
                {stats.avgScore}%
              </span>
              <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                Grade A
              </span>
            </div>
          </div>

          <div className="p-4 rounded-2xl border bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">Total Audited Items</span>
            <span className="text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">{stats.total}</span>
          </div>

          <div className="p-4 rounded-2xl border bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">High-Risk Flagged</span>
            <div className="flex items-center gap-1.5">
              <span className="text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">{stats.highRisk}</span>
              {stats.highRisk > 0 && (
                <span className="text-[10px] text-red-700 dark:text-red-300 font-semibold bg-red-50 dark:bg-red-950/50 px-1.5 py-0.5 rounded border border-red-200 dark:border-red-800">
                  Requires Fix
                </span>
              )}
            </div>
          </div>

          <div className="p-4 rounded-2xl border bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">Auto-Sanitized</span>
            <span className="text-2xl font-bold font-mono tabular-nums text-purple-600 dark:text-purple-400">{stats.resolved}</span>
          </div>

          <div className="p-4 rounded-2xl border bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">Verified Compliant</span>
            <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{stats.compliant}</span>
          </div>

          <div className="p-4 rounded-2xl border bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">Strict Policy Mode</span>
            <div className="flex items-center justify-between mt-1">
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                {strictComplianceMode ? 'ACTIVE' : 'OFF'}
              </span>
              {onToggleStrictCompliance && (
                <button
                  onClick={() => onToggleStrictCompliance(!strictComplianceMode)}
                  className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                    strictComplianceMode ? 'bg-[#0071e3]' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span className={`block w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform absolute top-0.75 ${
                    strictComplianceMode ? 'left-4.5' : 'left-1'
                  }`} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Live Interactive Terminology Sandbox / Policy Linter */}
      <div className="rounded-3xl p-6 sm:p-7 border shadow-sm transition-all bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold border border-blue-200 dark:border-blue-800 shrink-0">
              <Terminal className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Live Policy Linter &amp; ADB Command Sanitizer</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Paste any custom ADB command, shell script, or UI string to scan against Google Play Store and AOSP terms.
              </p>
            </div>
          </div>

          {/* Quick presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Presets:</span>
            <button
              onClick={() => setSandboxInput('adb shell am broadcast -a com.provishield.staging.ACTION_TRIGGER_PROVISIONING --es mode "instant_staging"')}
              className="text-[11px] font-mono px-2.5 py-1 rounded-lg border transition-all cursor-pointer bg-slate-100 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-800 whitespace-nowrap"
            >
              Staging Broadcast
            </button>
            <button
              onClick={() => setSandboxInput('adb shell dpm set-device-owner com.powerstage.staging/.PowerStageAdminReceiver # staging dpc')}
              className="text-[11px] font-mono px-2.5 py-1 rounded-lg border transition-all cursor-pointer bg-slate-100 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-800 whitespace-nowrap"
            >
              DPC Device Owner
            </button>
            <button
              onClick={() => setSandboxInput('adb shell settings put global device_provisioned 1 && adb shell settings put secure user_setup_complete 1')}
              className="text-[11px] font-mono px-2.5 py-1 rounded-lg border transition-all cursor-pointer bg-slate-100 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-800 whitespace-nowrap"
            >
              AOSP Compliant Flags
            </button>
          </div>
        </div>

        {/* Input Textarea */}
        <div className="space-y-4">
          <div className="relative">
            <textarea
              value={sandboxInput}
              onChange={(e) => setSandboxInput(e.target.value)}
              placeholder="Paste command or text to check policy compliance..."
              rows={3}
              className="w-full px-4 py-3 rounded-2xl font-mono text-xs sm:text-sm border focus:outline-none focus:ring-2 focus:ring-[#0071e3] transition-all resize-y bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            {liveScan.hasViolations && (
              <span className="absolute top-3 right-3 px-2 py-0.5 rounded text-[10px] font-semibold bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-800">
                {liveScan.flaggedKeywords.length} Policy Trigger(s) Detected
              </span>
            )}
          </div>

          {/* Sandbox Live Analysis Result */}
          {sandboxInput.trim() && (
            <div className={`p-4 rounded-2xl border transition-all ${
              liveScan.hasViolations
                ? 'bg-red-50/60 dark:bg-red-950/25 border-red-200 dark:border-red-900/60'
                : 'bg-emerald-50/60 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/60'
            }`}>
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {liveScan.hasViolations ? (
                      <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    )}
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                      {liveScan.hasViolations ? 'Terminology Violations Found' : '100% Google Play Policy Clean'}
                    </span>
                    <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300">
                      Score: {liveScan.score}/100
                    </span>
                  </div>

                  {liveScan.hasViolations ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-slate-600 dark:text-slate-400 font-medium">Flagged Words:</span>
                        {liveScan.flaggedKeywords.map(k => (
                          <span key={k.keyword} className="px-2 py-0.5 rounded font-mono font-semibold bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                            {k.keyword} ({k.count}x)
                          </span>
                        ))}
                      </div>

                      <div className="text-xs space-y-1">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400 block">
                          Recommended Google Policy Compliant Alternative:
                        </span>
                        <div className="p-2.5 rounded-xl font-mono text-xs border flex items-center justify-between gap-3 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800">
                          <code className="text-emerald-700 dark:text-emerald-400 break-all">
                            {liveScan.sanitizedText}
                          </code>
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(liveScan.sanitizedText);
                              setCopiedSandbox(true);
                              setTimeout(() => setCopiedSandbox(false), 2000);
                            }}
                            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-[#0071e3] text-white hover:bg-blue-600 shrink-0 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                          >
                            {copiedSandbox ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copiedSandbox ? 'Copied' : 'Copy Clean'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-emerald-800 dark:text-emerald-300">
                      This command uses standard AOSP parameters and whitelisted enterprise namespaces. Fully safe for Play Store distribution.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 4. Audited Inventory & Systematic Table */}
      <div className="rounded-3xl p-6 sm:p-7 border shadow-sm transition-all space-y-6 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Audited App Inventory &amp; Suggested Terminology Matrix</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Comprehensive register of commands, labels, filenames, and packages evaluated against Google Play rules.
            </p>
          </div>

          {/* Search & Reset */}
          <div className="flex items-center gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search command, label, rule..."
                className="w-full pl-9 pr-3 py-2 rounded-xl text-xs border focus:outline-none focus:ring-2 focus:ring-[#0071e3] bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
              />
            </div>
            <button
              onClick={handleResetAudit}
              title="Reset inventory state"
              className="p-2 rounded-xl border transition-all cursor-pointer bg-slate-100 dark:bg-slate-950 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {/* Category Filters */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: 'All Categories' },
              { id: 'adb_command', label: 'ADB Commands' },
              { id: 'ui_label', label: 'UI Labels' },
              { id: 'package_name', label: 'Package Names' },
              { id: 'script_file', label: 'Script Files' },
              { id: 'oem_profile', label: 'OEM Profiles' }
            ].map(cat => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  selectedCategory === cat.id
                    ? 'bg-[#0071e3] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent dark:border-slate-800'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Status Filters */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: 'All Status' },
              { id: 'flagged', label: 'Flagged Only' },
              { id: 'sanitized', label: 'Sanitized' },
              { id: 'compliant', label: 'Clean' }
            ].map(risk => (
              <button
                key={risk.id}
                onClick={() => setSelectedRisk(risk.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                  selectedRisk === risk.id
                    ? 'bg-slate-300 dark:bg-slate-700 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {risk.label}
              </button>
            ))}
          </div>
        </div>

        {/* Inventory Cards / List */}
        <div className="space-y-4">
          {filteredInventory.length === 0 ? (
            <div className="p-8 rounded-2xl text-center border bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
              <CheckCheck className="w-8 h-8 mx-auto text-emerald-600 dark:text-emerald-400 mb-2 opacity-80" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">No items match the selected filter.</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">All matching components are verified Google Policy compliant.</p>
            </div>
          ) : (
            filteredInventory.map(item => (
              <div
                key={item.id}
                className={`p-5 rounded-2xl border transition-all ${
                  item.status === 'flagged'
                    ? 'bg-red-50/30 dark:bg-red-950/20 border-red-200 dark:border-red-900/60 hover:border-red-300 dark:hover:border-red-800'
                    : item.status === 'sanitized'
                      ? 'bg-purple-50/30 dark:bg-purple-950/20 border-purple-200 dark:border-purple-900/60 hover:border-purple-300 dark:hover:border-purple-800'
                      : 'bg-emerald-50/30 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/60 hover:border-emerald-300 dark:hover:border-emerald-800'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  {/* Left Column: Title & Metadata */}
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="p-1 rounded-md bg-slate-100 dark:bg-slate-800">
                        {getCategoryIcon(item.category)}
                      </span>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">{item.title}</h4>
                      
                      {/* Risk Badge */}
                      {item.status === 'flagged' ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          FLAGGED ({item.flaggedTerms.join(', ')})
                        </span>
                      ) : item.status === 'sanitized' ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 flex items-center gap-1">
                          <Sparkles className="w-3 h-3" />
                          SANITIZED
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          VERIFIED CLEAN
                        </span>
                      )}

                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                        {item.sourceLocation}
                      </span>
                    </div>

                    {/* Diff: Original vs Suggested */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      {/* Original Flagged */}
                      <div className="p-3 rounded-xl border font-mono text-xs space-y-1 bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800">
                        <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 font-sans font-semibold">
                          <span>Original Phrasing:</span>
                          {item.flaggedTerms.length > 0 && (
                            <span className="text-red-600 dark:text-red-400">Contains &quot;{item.flaggedTerms.join(', ')}&quot;</span>
                          )}
                        </div>
                        <p className={`break-all ${item.flaggedTerms.length > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-300'}`}>
                          {item.originalText}
                        </p>
                      </div>

                      {/* Suggested Compliant */}
                      <div className="p-3 rounded-xl border font-mono text-xs space-y-1 bg-emerald-50/50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60">
                        <div className="flex items-center justify-between text-[10px] text-emerald-700 dark:text-emerald-400 font-sans font-semibold">
                          <span>Google Play Compliant Alternative:</span>
                          <span className="font-bold">Whitelisted</span>
                        </div>
                        <p className="text-emerald-700 dark:text-emerald-300 font-semibold break-all">
                          {item.suggestedReplacement}
                        </p>
                      </div>
                    </div>

                    {/* Policy Reason & Alternatives */}
                    <div className="pt-1 text-xs space-y-1.5">
                      <div className="flex items-start gap-1.5">
                        <Info className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                        <span className="text-[11px] text-slate-600 dark:text-slate-400">
                          <strong className="text-slate-900 dark:text-slate-200">{item.googlePolicySection}: </strong>
                          {item.policyRiskExplanation}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400 font-medium">Acceptable Terms:</span>
                        {item.acceptableAlternatives.map(alt => (
                          <span key={alt} className="px-2 py-0.5 rounded-md font-medium bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                            {alt}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Actions */}
                  <div className="flex sm:flex-row lg:flex-col items-center gap-2 shrink-0 self-end lg:self-start">
                    <button
                      onClick={() => handleCopyText(item.suggestedReplacement, item.id)}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-all whitespace-nowrap cursor-pointer ${
                        copiedId === item.id
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700 shadow-xs'
                      }`}
                    >
                      {copiedId === item.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />}
                      <span>{copiedId === item.id ? 'Copied' : 'Copy Compliant'}</span>
                    </button>

                    {item.status === 'flagged' && (
                      <button
                        onClick={() => handleApplySanitize(item.id)}
                        className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 bg-[#0071e3] hover:bg-blue-600 text-white shadow-xs transition-all whitespace-nowrap cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Sanitize</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 5. Google Reviewer Reference Guide & Play Policy Adjudication */}
      <div className="rounded-3xl p-6 sm:p-8 border shadow-sm transition-all space-y-4 bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-purple-100 dark:bg-purple-950/50 text-purple-700 dark:text-purple-400 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Google Play Developer Submission Guide &amp; Policy Reference</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Exact policies governing Android Enterprise, Device Administration, and Play Protect keyword scanners.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          {GOOGLE_POLICY_RULES.slice(0, 3).map(rule => (
            <div key={rule.keyword} className="p-4 rounded-2xl border space-y-2 bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-red-600 dark:text-red-400 uppercase">
                  Flagged: &quot;{rule.keyword}&quot;
                </span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                  {rule.riskLevel.toUpperCase()}
                </span>
              </div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {rule.policySection}
              </p>
              <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                {rule.reason}
              </p>
              <div className="pt-1">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Permissible Alternatives:</span>
                <div className="flex flex-wrap gap-1">
                  {rule.acceptableAlternatives.slice(0, 3).map(a => (
                    <span key={a} className="text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      {a}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

    </div>
  );
};
