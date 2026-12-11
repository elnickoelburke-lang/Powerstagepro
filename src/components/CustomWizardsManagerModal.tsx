import React, { useState, useRef } from 'react';
import {
  X,
  Plus,
  Trash2,
  Search,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Upload,
  Download
} from 'lucide-react';
import { CustomWizardTarget } from '../types';

interface CustomWizardsManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  targets: CustomWizardTarget[];
  onUpdateTargets: (newTargets: CustomWizardTarget[]) => void;
}

export const CustomWizardsManagerModal: React.FC<CustomWizardsManagerModalProps> = ({
  isOpen,
  onClose,
  targets,
  onUpdateTargets,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [filterEnabled, setFilterEnabled] = useState<'all' | 'enabled' | 'disabled'>('all');

  const [showAddForm, setShowAddForm] = useState(false);
  const [newPackageName, setNewPackageName] = useState('');
  const [newFriendlyName, setNewFriendlyName] = useState('');
  const [newManufacturer, setNewManufacturer] = useState('Custom OEM');
  const [newSecondaryPackages, setNewSecondaryPackages] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const enabledCount = targets.filter(t => t.isEnabled).length;

  const filteredTargets = targets.filter(t => {
    const matchesSearch =
      t.packageName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.friendlyName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.manufacturer.toLowerCase().includes(searchTerm.toLowerCase());

    if (!matchesSearch) return false;
    if (filterEnabled === 'enabled') return t.isEnabled;
    if (filterEnabled === 'disabled') return !t.isEnabled;
    return true;
  });

  const handleToggle = (id: string) => {
    const updated = targets.map(t =>
      t.id === id ? { ...t, isEnabled: !t.isEnabled } : t
    );
    onUpdateTargets(updated);
  };

  const handleToggleAll = (enable: boolean) => {
    const updated = targets.map(t => ({ ...t, isEnabled: enable }));
    onUpdateTargets(updated);
  };

  const handleDelete = (id: string) => {
    const updated = targets.filter(t => t.id !== id);
    onUpdateTargets(updated);
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPkg = newPackageName.trim();
    if (!cleanPkg) return;

    const secondary = newSecondaryPackages
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    const newTarget: CustomWizardTarget = {
      id: `custom-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      packageName: cleanPkg,
      friendlyName: newFriendlyName.trim() || cleanPkg,
      manufacturer: newManufacturer.trim() || 'Custom OEM',
      isEnabled: true,
      isDefault: false,
      secondaryPackages: secondary.length > 0 ? secondary : undefined,
      addedAt: new Date().toISOString(),
    };

    onUpdateTargets([newTarget, ...targets]);
    setNewPackageName('');
    setNewFriendlyName('');
    setNewSecondaryPackages('');
    setShowAddForm(false);
  };

  const handleExportTargets = () => {
    try {
      const data = {
        app: 'PowerStage Pro',
        type: 'custom_wizard_targets',
        exportDate: new Date().toISOString(),
        targets: targets
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `powerstage_wizard_targets_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Failed to export wizard targets', e);
    }
  };

  const handleImportTargets = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);
        const importedList = parsed.targets || (Array.isArray(parsed) ? parsed : null);

        if (Array.isArray(importedList) && importedList.length > 0) {
          const existingPkgs = new Set(targets.map(t => t.packageName.toLowerCase()));
          const newEntries: CustomWizardTarget[] = [];

          importedList.forEach((item: Partial<CustomWizardTarget>) => {
            if (item.packageName && !existingPkgs.has(item.packageName.toLowerCase())) {
              newEntries.push({
                id: item.id || `custom-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
                packageName: item.packageName.trim(),
                friendlyName: item.friendlyName || item.packageName,
                manufacturer: item.manufacturer || 'Imported OEM',
                isEnabled: item.isEnabled ?? true,
                isDefault: false,
                secondaryPackages: item.secondaryPackages,
                addedAt: item.addedAt || new Date().toISOString()
              });
              existingPkgs.add(item.packageName.toLowerCase());
            }
          });

          if (newEntries.length > 0) {
            onUpdateTargets([...newEntries, ...targets]);
          }
        }
      } catch (err) {
        console.error('Failed to parse imported wizard targets', err);
      } finally {
        if (e.target) e.target.value = '';
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
      <div
        className="w-full max-w-3xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] text-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 tracking-tight">
                  Customizable Setup Wizard Target List
                </h2>
                <span className="text-[11px] font-mono font-semibold text-emerald-700">
                  {enabledCount} / {targets.length} Armed
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically suppresses matching OEM setup packages on attached USB hardware during staging.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 transition-colors cursor-pointer"
            title="Close Manager"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="p-4 border-b border-slate-200 bg-white flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by package name or OEM..."
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-xs">
              {(['all', 'enabled', 'disabled'] as const).map(flt => (
                <button
                  key={flt}
                  onClick={() => setFilterEnabled(flt)}
                  className={`px-2.5 py-1 rounded-lg capitalize transition-colors cursor-pointer ${
                    filterEnabled === flt
                      ? 'bg-white text-slate-900 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {flt}
                </button>
              ))}
            </div>

            <button
              onClick={() => setShowAddForm(!showAddForm)}
              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showAddForm ? 'Cancel' : 'Add Wizard'}</span>
            </button>
          </div>
        </div>

        {/* Add Wizard Form */}
        {showAddForm && (
          <form onSubmit={handleAddCustom} className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-blue-600" />
                <span>Add Custom Setup Wizard to Auto-Exit List</span>
              </h4>
              <span className="text-[10px] text-slate-500">Suppressed on connected hardware</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Package Name</label>
                <input
                  type="text"
                  value={newPackageName}
                  onChange={(e) => setNewPackageName(e.target.value)}
                  placeholder="e.g. com.oem.customsetup"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Friendly Display Name</label>
                <input
                  type="text"
                  value={newFriendlyName}
                  onChange={(e) => setNewFriendlyName(e.target.value)}
                  placeholder="e.g. Regional Retail Setup"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Manufacturer / Origin</label>
                <input
                  type="text"
                  value={newManufacturer}
                  onChange={(e) => setNewManufacturer(e.target.value)}
                  placeholder="e.g. Vivo, Realme, Carrier"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">Secondary Companion Packages (comma-separated, optional)</label>
              <input
                type="text"
                value={newSecondaryPackages}
                onChange={(e) => setNewSecondaryPackages(e.target.value)}
                placeholder="e.g. com.oem.legal, com.oem.accountsetup"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-lg transition-colors cursor-pointer"
              >
                Save Package to List
              </button>
            </div>
          </form>
        )}

        {/* Wizard Items List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-slate-50/50">
          {filteredTargets.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-xs">
              No setup wizards match your search criteria.
            </div>
          ) : (
            filteredTargets.map((target) => (
              <div
                key={target.id}
                className={`p-3.5 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  target.isEnabled
                    ? 'bg-white border-slate-200 hover:border-blue-300 shadow-xs'
                    : 'bg-slate-100/70 border-slate-200 opacity-65'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${target.isEnabled ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                    <h4 className="text-sm font-semibold text-slate-900">
                      {target.friendlyName}
                    </h4>
                    <span className="text-[11px] font-mono text-slate-500">
                      · {target.manufacturer}
                    </span>
                    {target.isDefault && (
                      <span className="text-[11px] font-mono text-slate-400">
                        · Preset
                      </span>
                    )}
                  </div>

                  <div className="text-xs font-mono text-blue-700 break-all pl-4">
                    {target.packageName}
                  </div>

                  {target.secondaryPackages && target.secondaryPackages.length > 0 && (
                    <div className="text-[11px] text-slate-500 pl-4">
                      Companion packages: <span className="font-mono text-slate-700">{target.secondaryPackages.join(', ')}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggle(target.id)}
                    className={`px-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer flex items-center gap-1.5 text-xs font-semibold ${
                      target.isEnabled
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                        : 'bg-slate-100 text-slate-600 border-slate-200 hover:text-slate-900'
                    }`}
                  >
                    {target.isEnabled ? <ToggleRight className="w-4 h-4 text-emerald-600" /> : <ToggleLeft className="w-4 h-4" />}
                    <span>{target.isEnabled ? 'Armed' : 'Disabled'}</span>
                  </button>

                  {!target.isDefault && (
                    <button
                      type="button"
                      onClick={() => handleDelete(target.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
                      title="Remove from list"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 bg-white flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-500">
            <button
              onClick={() => handleToggleAll(true)}
              className="text-blue-600 hover:underline cursor-pointer font-medium"
            >
              Arm All
            </button>
            <span>·</span>
            <button
              onClick={() => handleToggleAll(false)}
              className="text-slate-500 hover:text-slate-900 cursor-pointer font-medium"
            >
              Disarm All
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportTargets}
            className="hidden"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 text-xs text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
              title="Import wizard package targets from a JSON file"
            >
              <Upload className="w-3.5 h-3.5 text-blue-600" />
              <span>Import Targets</span>
            </button>

            <button
              onClick={handleExportTargets}
              className="px-3 py-1.5 text-xs text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
              title="Export wizard targets to a JSON file"
            >
              <Download className="w-3.5 h-3.5 text-blue-600" />
              <span>Export Targets</span>
            </button>

            <button
              onClick={onClose}
              className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-medium transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
