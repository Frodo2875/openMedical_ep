import { WorkbenchBoundary } from "./components/WorkbenchBoundary";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";

import { useMedicines } from "./hooks/useMedicines";
import { useSettings } from "./hooks/useSettings";
import { useTheme } from "./hooks/useTheme";
import { getAiConfigStatus } from "./lib/api";
import { createMedicinesBatch, getMedicine } from "./lib/api";
import type { Medicine, Settings } from "./types";
import {
  AddModal,
  type AddSuccessPayload,
  type MedicineDraft,
} from "./components/AddModal";
const AiPanel = lazy(() =>
  import("./components/AiPanel").then((m) => ({ default: m.AiPanel })),
);
import { Layout } from "./components/Layout";
import { MedicineDetailModal } from "./components/MedicineDetailModal";
import { MedGrid } from "./components/MedGrid";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { StatsRow } from "./components/StatsRow";
const InventoryChat = lazy(() =>
  import("./components/InventoryChat").then((m) => ({
    default: m.InventoryChat,
  })),
);
const PatrolPanel = lazy(() =>
  import("./components/PatrolPanel").then((m) => ({ default: m.PatrolPanel })),
);
const KnowledgePanel = lazy(() =>
  import("./components/KnowledgePanel").then((m) => ({
    default: m.KnowledgePanel,
  })),
);
const FamilyPanel = lazy(() =>
  import("./components/FamilyPanel").then((m) => ({ default: m.FamilyPanel })),
);
import {
  familyContext,
  familyMedicines,
  familyPreview,
  familyCommit,
} from "./lib/family";
import type { FamilyContext, FamilyMedicine } from "./types/family";
import { searchMedicineKnowledge } from "./lib/knowledge";

type MainTab =
  "ai" | "manual" | "inventory" | "patrol" | "knowledge" | "family";
const AI_SETUP_PROMPT_STORAGE_KEY = "medkit_ai_setup_prompt_seen";

function hasLocalAiSettings(settings: Settings) {
  return Boolean(
    settings.aiBaseUrl.trim() ||
    settings.aiApiKey.trim() ||
    settings.aiModel.trim(),
  );
}

export default function App() {
  const { settings, updateSettings } = useSettings();
  const { resolvedTheme } = useTheme(settings.themePreference);
  const {
    allMedicines,
    medicines,
    stats,
    loading,
    error,
    filter,
    setFilter,
    refresh,
    addMedicine,
    updateMedicine,
    deleteMedicine,
  } = useMedicines(settings.expiringDays);
  const [family, setFamily] = useState<FamilyContext>();
  const [familyRows, setFamilyRows] = useState<FamilyMedicine[]>([]);
  const [workScope, setWorkScope] = useState("");
  const [familyFilter, setFamilyFilter] = useState("");
  const [addOwnerId, setAddOwnerId] = useState("legacy");
  async function refreshFamily() {
    try {
      const c = await familyContext();
      setFamily(c);
      if (c.canManage) setFamilyRows(await familyMedicines(undefined, true));
    } catch {
      /* Original single-user workflows stay available. */
    }
  }
  useEffect(() => {
    void refreshFamily();
  }, [allMedicines]);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [editingMedicine, setEditingMedicine] = useState<Medicine | null>(null);
  const [detailMedicine, setDetailMedicine] = useState<Medicine | null>(null);
  const [knowledgeMedicineId, setKnowledgeMedicineId] = useState<
    number | undefined
  >();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<MainTab>(settings.defaultHomeTab);
  const [aiMounted, setAiMounted] = useState(settings.defaultHomeTab === "ai");
  useEffect(() => {
    if (activeTab === "ai") setAiMounted(true);
  }, [activeTab]);
  const [manualQuery, setManualQuery] = useState("");
  const [addSuccessMessage, setAddSuccessMessage] = useState("");
  const [aiSetupPrompt, setAiSetupPrompt] = useState<{
    defaultBaseUrl: string;
    defaultModel: string;
  } | null>(null);
  const addSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setActiveTab(settings.defaultHomeTab);
  }, [settings.defaultHomeTab]);

  useEffect(() => {
    return () => {
      if (addSuccessTimerRef.current) {
        clearTimeout(addSuccessTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const hasPrompted =
      window.localStorage.getItem(AI_SETUP_PROMPT_STORAGE_KEY) === "1";

    if (hasPrompted || hasLocalAiSettings(settings)) {
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const configStatus = await getAiConfigStatus();

        if (cancelled || configStatus.hasServerAiConfig) {
          return;
        }

        window.localStorage.setItem(AI_SETUP_PROMPT_STORAGE_KEY, "1");
        setAiSetupPrompt({
          defaultBaseUrl: configStatus.defaultBaseUrl,
          defaultModel: configStatus.defaultModel,
        });
        setSettingsModalOpen(true);
      } catch {
        // Ignore onboarding failures and let the app continue normally.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [settings.aiApiKey, settings.aiBaseUrl, settings.aiModel]);

  const handleCreate = async (data: MedicineDraft) => {
    let created: Medicine;
    if (family?.canManage && addOwnerId !== "legacy") {
      const p = await familyPreview({
        kind: "inventory",
        ownerId: addOwnerId,
        command: { type: "create", medicine: data },
      });
      created = (await familyCommit<{ medicine: Medicine }>(p.id)).medicine;
      await refresh();
    } else created = await addMedicine(data);
    // Enrichment is independent: failure never rolls back a confirmed inventory entry.
    void searchMedicineKnowledge(created.id).catch(() => {});
  };

  const handleCreateBatch = async (items: MedicineDraft[]) => {
    if (family?.canManage && addOwnerId !== "legacy") {
      const p = await familyPreview({
        kind: "inventory",
        ownerId: addOwnerId,
        command: { type: "import", medicines: items },
      });
      await familyCommit(p.id);
    } else await createMedicinesBatch(items);
    await refresh();
  };

  const handleUpdate = async (id: number, data: MedicineDraft) => {
    await updateMedicine(id, data);
  };

  const handleDelete = async (medicine: Medicine) => {
    await deleteMedicine(medicine.id);
  };

  const handleOpenAddModal = () => {
    setEditingMedicine(null);
    setAddModalOpen(true);
  };

  const handleCloseSettingsModal = () => {
    setSettingsModalOpen(false);
    setAiSetupPrompt(null);
  };

  const handleCreateSuccess = ({ count, names }: AddSuccessPayload) => {
    const message =
      count <= 1
        ? `${names[0] || "药品"} 已加入药箱`
        : `${count} 条药品已加入药箱`;

    setAddSuccessMessage(message);

    if (addSuccessTimerRef.current) {
      clearTimeout(addSuccessTimerRef.current);
    }

    addSuccessTimerRef.current = setTimeout(() => {
      setAddSuccessMessage("");
      addSuccessTimerRef.current = null;
    }, 2600);
  };

  const filteredMedicines = medicines.filter((medicine) => {
    if (
      familyFilter &&
      !familyRows.some(
        (m) => m.id === medicine.id && m.owner_id === familyFilter,
      )
    )
      return false;
    const query = manualQuery.trim().toLowerCase();

    if (!query) {
      return true;
    }

    const haystack = [
      medicine.name,
      medicine.brand,
      medicine.name_en,
      medicine.spec,
      medicine.quantity,
      medicine.expires_at,
      medicine.category,
      medicine.usage_desc,
      medicine.location,
      medicine.notes,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });

  const hasActiveFilters = Boolean(
    filter.category || filter.status || manualQuery.trim() || familyFilter,
  );

  const handleClearListFilters = () => {
    setFilter((current) => ({
      ...current,
      category: undefined,
      status: undefined,
    }));
    setManualQuery("");
    setFamilyFilter("");
  };

  const renderSidebar = (onClose?: () => void) => (
    <Sidebar
      stats={stats}
      selectedCategory={filter.category}
      onSelectCategory={(category) =>
        setFilter((current) => ({ ...current, category }))
      }
      onClose={onClose}
    />
  );

  return (
    <>
      <Layout
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          setSidebarOpen(false);
        }}
        resolvedTheme={resolvedTheme}
        onToggleTheme={() =>
          updateSettings({
            themePreference: resolvedTheme === "dark" ? "light" : "dark",
          })
        }
        onOpenSettings={() => {
          setAiSetupPrompt(null);
          setSettingsModalOpen(true);
        }}
        onOpenSidebar={() => setSidebarOpen(true)}
        onAddMedicine={handleOpenAddModal}
      >
        <WorkbenchBoundary>
          <Suspense
            fallback={
              <p role="status" className="p-4">
                正在加载工作台…
              </p>
            }
          >
            {activeTab === "family" && (
              <FamilyPanel
                onInventory={(m) => setDetailMedicine(m)}
                scopeValue={workScope}
                onScopeChange={setWorkScope}
                settings={settings}
                onChanged={async () => {
                  await refresh();
                  await refreshFamily();
                }}
                onKnowledge={(m) => {
                  setKnowledgeMedicineId(m.id);
                  setActiveTab("knowledge");
                }}
                onMaintenance={(scope) => {
                  setWorkScope(scope);
                  setActiveTab("patrol");
                }}
              />
            )}
            {activeTab === "inventory" && (
              <InventoryChat settings={settings} onChanged={refresh} />
            )}
            {activeTab === "patrol" && (
              <PatrolPanel
                key={workScope}
                ownerId={workScope || undefined}
                scopeLabel={
                  family?.owners.find((o) => o.id === workScope)?.name
                }
                onClearScope={() => setWorkScope("")}
                settings={settings}
                onChanged={refresh}
              />
            )}
            {workScope && activeTab !== "family" && (
              <div
                className="mb-2 flex flex-wrap gap-2 text-sm"
                aria-label="家庭范围导航"
              >
                <span>
                  家庭上下文：
                  {family?.owners.find((o) => o.id === workScope)?.name}
                </span>
                <button onClick={() => setActiveTab("family")}>
                  返回当前成员药箱
                </button>
                <button onClick={() => setWorkScope("")}>明确切换全家庭</button>
              </div>
            )}
            {activeTab === "knowledge" && (
              <KnowledgePanel
                settings={settings}
                medicines={allMedicines}
                initialMedicineId={knowledgeMedicineId}
              />
            )}
            <section
              className={
                activeTab === "ai"
                  ? "flex min-h-0 flex-1 overflow-hidden"
                  : "hidden"
              }
              aria-hidden={activeTab !== "ai"}
            >
              {(aiMounted || activeTab === "ai") && (
                <AiPanel
                  settings={settings}
                  medicines={allMedicines}
                  medicinesLoading={loading}
                  onAddMedicine={handleOpenAddModal}
                />
              )}
            </section>

            <section
              className={
                activeTab === "manual"
                  ? "flex min-h-0 flex-1 flex-col overflow-hidden"
                  : "hidden"
              }
              aria-hidden={activeTab !== "manual"}
            >
              <div className="flex min-h-0 flex-1 flex-col gap-4 md:gap-5">
                <div className="px-1">
                  <h2 className="text-[26px] font-semibold leading-none text-ink md:text-[30px]">
                    药品列表
                  </h2>
                  {family?.canManage && (
                    <label className="mt-3 block text-sm">
                      成员/公共药箱筛选
                      <select
                        aria-label="原列表归属筛选"
                        className="mt-1 block w-full max-w-full rounded-lg border border-border bg-surface p-2 md:ml-2 md:inline-block md:w-auto"
                        value={familyFilter}
                        onChange={(e) => setFamilyFilter(e.target.value)}
                      >
                        <option value="">全部归属</option>
                        {family.owners.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                            {o.archived ? "（已归档）" : ""} #{o.id}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="mt-2.5">
                    <StatsRow
                      stats={stats}
                      expiringDays={settings.expiringDays}
                    />
                  </div>
                </div>

                <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-[240px_minmax(0,1fr)] md:gap-5">
                  <aside className="hidden min-h-0 overflow-y-auto md:block">
                    {renderSidebar()}
                  </aside>
                  <div className="min-h-0 min-w-0 flex-1">
                    <MedGrid
                      medicines={filteredMedicines}
                      stats={stats}
                      loading={loading}
                      error={error}
                      expiringDays={settings.expiringDays}
                      defaultViewMode={settings.defaultListView}
                      searchQuery={manualQuery}
                      selectedCategory={filter.category}
                      selectedStatus={filter.status}
                      hasActiveFilters={hasActiveFilters}
                      onSearchQueryChange={setManualQuery}
                      onStatusChange={(status) =>
                        setFilter((current) => ({ ...current, status }))
                      }
                      onClearFilters={handleClearListFilters}
                      onOpenMedicine={(medicine) => setDetailMedicine(medicine)}
                      onEditMedicine={(medicine) => {
                        setEditingMedicine(medicine);
                        setAddModalOpen(true);
                      }}
                      onDeleteMedicine={handleDelete}
                      onRefresh={refresh}
                    />
                  </div>
                </div>
              </div>
            </section>
          </Suspense>
        </WorkbenchBoundary>
      </Layout>

      {sidebarOpen && activeTab === "manual" && (
        <div className="fixed inset-0 z-40 bg-overlay/60 md:hidden">
          <div
            className="absolute inset-0"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <div className="relative h-full w-[84vw] max-w-[320px] overflow-y-auto bg-bg shadow-2xl">
            {renderSidebar(() => setSidebarOpen(false))}
          </div>
        </div>
      )}

      {addSuccessMessage && (
        <div className="pointer-events-none fixed inset-x-4 top-20 z-[70] flex justify-center sm:inset-x-auto sm:right-6 sm:top-20 sm:justify-end">
          <div
            role="status"
            aria-live="polite"
            className="flex w-full max-w-sm items-start gap-3 rounded-[20px] border border-status-ok/20 bg-status-ok-bg px-4 py-3 text-status-ok shadow-alert animate-fadeUp"
          >
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-status-ok/10">
              <CheckCircle2
                aria-hidden="true"
                className="h-[18px] w-[18px]"
                strokeWidth={2.2}
              />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-status-ok">
                添加成功
              </div>
              <p className="mt-1 text-[13px] leading-5 text-ink2">
                {addSuccessMessage}
              </p>
            </div>
          </div>
        </div>
      )}

      <AddModal
        open={addModalOpen}
        onClose={() => {
          setAddModalOpen(false);
          setEditingMedicine(null);
        }}
        initialData={editingMedicine || undefined}
        medicineId={editingMedicine?.id}
        settings={settings}
        familyOwners={
          family?.canManage
            ? family.owners.filter((o) => !o.archived)
            : undefined
        }
        familyOwnerId={addOwnerId}
        onFamilyOwnerChange={setAddOwnerId}
        onCreate={handleCreate}
        onCreateBatch={handleCreateBatch}
        onUpdate={handleUpdate}
        onCreateSuccess={handleCreateSuccess}
      />

      <MedicineDetailModal
        medicine={detailMedicine}
        familyOwnerLabel={
          familyRows.find((m) => m.id === detailMedicine?.id)?.owner_name
        }
        onKnowledge={(medicine) => {
          setKnowledgeMedicineId(medicine.id);
          setDetailMedicine(null);
          setActiveTab("knowledge");
        }}
        expiringDays={settings.expiringDays}
        onInventoryChanged={async (medicine) => {
          setDetailMedicine(await getMedicine(medicine.id));
          await refresh();
        }}
        onClose={() => setDetailMedicine(null)}
        onEdit={(medicine) => {
          setDetailMedicine(null);
          setEditingMedicine(medicine);
          setAddModalOpen(true);
        }}
        onDelete={async (medicine) => {
          await handleDelete(medicine);
          setDetailMedicine(null);
        }}
      />

      <SettingsModal
        open={settingsModalOpen}
        onClose={handleCloseSettingsModal}
        settings={settings}
        resolvedTheme={resolvedTheme}
        updateSettings={updateSettings}
        onImported={refresh}
        aiSetupPrompt={aiSetupPrompt}
      />
    </>
  );
}
