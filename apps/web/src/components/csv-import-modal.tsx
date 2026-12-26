"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from "@smartduka/ui";
import { Upload, X, AlertCircle, CheckCircle, FolderPlus, Sparkles, AlertTriangle, FileSpreadsheet, Folder } from "lucide-react";
import { downloadCSV } from "@/lib/csv-parser";
import {
  parseProductsCSVEnhanced as parseProductsCSV,
  getCSVTemplateEnhanced as getCSVTemplate,
  CSVParseResult,
} from "@/lib/csv-parser-enhanced";
import { config } from "@/lib/config";
import { BASIC_PRODUCT_CSV } from "@/lib/workspace-guide";
import { formatMoney } from "@/lib/currency";

interface Category {
  _id: string;
  name: string;
  slug: string;
}

interface ImportOptions {
  autoCreateCategories: boolean;
  autoSuggestCategories: boolean;
  updateExisting: boolean;
  skipDuplicates: boolean;
  targetCategoryId?: string; // Import all products to this category
}

interface ImportResult {
  imported: number;
  updated: number;
  skipped: number;
  categoriesCreated: string[];
  categorySuggestions: { [key: string]: string };
  errors?: string[];
}

interface CSVImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (products: any[], options?: ImportOptions) => Promise<ImportResult | void>;
  currency?: string;
  token?: string; // For loading categories
  categories?: Category[]; // Pre-loaded categories (optional)
}

function ImportProgress({ reading, count }: { reading: boolean; count: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const label = reading ? "Checking CSV rows" : `Importing ${count.toLocaleString()} ${count === 1 ? "product" : "products"}`;
  return (
    <div className="space-y-3" role="status" aria-atomic="true">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <FileSpreadsheet aria-hidden="true" className="h-5 w-5 text-primary" />{label}
        </span>
        <span aria-hidden="true" className="text-sm tabular-nums text-muted-foreground">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>
      </div>
      <div role="progressbar" aria-label={label} className="h-2 overflow-hidden rounded-full bg-primary/10">
        <div className="sd-import-sweep h-full w-2/5 rounded-full bg-primary" />
      </div>
      <style>{`
        @keyframes sd-import-slide { from { transform: translateX(0) } to { transform: translateX(150%) } }
        @media (prefers-reduced-motion: no-preference) {
          .sd-import-sweep { animation: sd-import-slide 1.3s ease-in-out infinite alternate }
        }
        @media (prefers-reduced-motion: reduce) { .sd-import-sweep { width: 100%; opacity: .55 } }
      `}</style>
      <p className="text-sm text-muted-foreground">
        {reading ? "Checking the file before preview." : seconds >= 15
          ? "Still waiting for confirmation. Keep this window open and avoid submitting the file again."
          : "Keep this window open while SmartDuka confirms the import."}
      </p>
    </div>
  );
}

export function CSVImportModal({ isOpen, onClose, onImport, token, currency, categories: preloadedCategories }: CSVImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parseResult, setParseResult] = useState<CSVParseResult | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const busy = useRef(false);

  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [categories, setCategories] = useState<Category[]>(preloadedCategories || []);
  const [loadingCategories, setLoadingCategories] = useState(false);
  
  // Import options
  const [options, setOptions] = useState<ImportOptions>({
    autoCreateCategories: true,
    autoSuggestCategories: true,
    updateExisting: false,
    skipDuplicates: true,
    targetCategoryId: undefined,
  });

  // Load categories if token is provided and no preloaded categories
  useEffect(() => {
    if (!token || !isOpen || preloadedCategories?.length) return;

    const loadCategories = async () => {
      try {
        setLoadingCategories(true);
        const res = await fetch(`${config.apiUrl}/inventory/categories`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (!res.ok) throw new Error('Failed to load categories');
        const text = await res.text();
        const data = text ? JSON.parse(text) : [];
        // Handle both array format and object format { categories: [...], meta: {...} }
        const categoriesArray = Array.isArray(data) ? data : (data.categories || []);
        setCategories(categoriesArray);
      } catch (err) {
        console.error('Failed to load categories:', err);
      } finally {
        setLoadingCategories(false);
      }
    };

    loadCategories();
  }, [token, isOpen, preloadedCategories]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile || busy.current) return;
    busy.current = true;
    setSubmitError("");
    setFile(selectedFile); setErrors([]); setWarnings([]); setImportResult(null);
    setParseResult(null); setReviewed(false); setParsing(true);
    try {
      const result = await parseProductsCSV(selectedFile);
      setParseResult(result); setErrors(result.errors); setWarnings(result.warnings || []);
    } catch {
      setErrors(['Unable to read this CSV. Save your spreadsheet as CSV and try again.']);
    } finally { busy.current = false; setParsing(false); }
  };

  const handleImport = async () => {
    if (busy.current || !reviewed || !file || !parseResult?.data?.length || importResult) return;
    busy.current = true;
    setSubmitError("");
    try {
      setIsLoading(true);
      const importRes = await onImport(parseResult.data, options);
      if (!importRes || !['imported', 'updated', 'skipped'].every(key => Number.isSafeInteger(importRes[key as 'imported' | 'updated' | 'skipped']) && importRes[key as 'imported' | 'updated' | 'skipped'] >= 0)) {
        throw new Error('Import result could not be confirmed. Check the catalogue before retrying the same file.');
      }
      setImportResult(importRes);
      if (importRes.errors?.length) setErrors(prev => [...prev, ...importRes.errors!]);
      setFile(null); setParseResult(null); setReviewed(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err: any) {
      setSubmitError(err?.message || "Import could not be confirmed. Check your catalogue before retrying.");
    } finally { busy.current = false; setIsLoading(false); }
  };

  const close = () => {
    if (busy.current) return;
    setSubmitError(""); setFile(null); setParseResult(null); setImportResult(null);
    setErrors([]); setWarnings([]); setReviewed(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    onClose();
  };

  const handleDownloadTemplate = () => {
    const template = getCSVTemplate(false).replace("Selling Price (KES)*", "price").replace("Cost Price (KES)", "cost");
    downloadCSV(template, "products-template.csv");
  };

  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent style={{ width: importResult ? "min(96vw, 640px)" : "min(96vw, 1080px)", maxWidth: "none", maxHeight: "92dvh", display: "flex" }}
        className="flex-col gap-0 overflow-hidden rounded-2xl p-0">
        <DialogHeader className="shrink-0 border-b px-5 py-4 text-left sm:px-7">
          <DialogTitle>{importResult ? "Import results" : "Import products"}</DialogTitle>
          {!importResult && <p className="text-sm text-muted-foreground">Check prices in {currency || "your shop currency"} and opening stock before importing.</p>}
        </DialogHeader>
        <div className="grid min-h-0 grid-cols-1 gap-5 overflow-y-auto p-5 sm:p-7 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="min-w-0 space-y-4 last:lg:col-span-2">
            {!importResult && <>
            <h3 className="text-sm font-semibold">Product file</h3>
          {/* File Upload */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              onChange={handleFileSelect}
              className="hidden"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading || parsing}
              className="w-full"
            >
              <Upload className="h-4 w-4 mr-2" />
              <span className="truncate">{parsing ? "Reading CSV…" : file ? file.name : "Select CSV File"}</span>
            </Button>
          </div>

            </>}
          {/* Parse Preview */}
          {parseResult && !importResult && (
            <div className="rounded-md border border-blue-500/40 bg-blue-500/10 p-3">
              <div className="flex gap-2 items-center">
                <FileSpreadsheet className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                  {parseResult.validRows} of {parseResult.totalRows} products ready to import
                </p>
              </div>
            </div>
          )}

          {!!parseResult?.data?.length && !importResult && (
            <div className="overflow-x-auto rounded-xl border">
              <p className="px-4 py-3 text-sm font-semibold">Preview · first {Math.min(5, parseResult.data.length)} valid rows</p>
              <table className="w-full text-sm tabular-nums">
                <thead className="bg-muted text-xs text-muted-foreground">
                  <tr><th className="p-3 text-left">Product</th><th className="hidden p-3 text-left sm:table-cell">SKU</th><th className="p-3 text-right">Price</th><th className="p-3 text-right">Stock</th></tr>
                </thead>
                <tbody className="divide-y">
                  {parseResult.data.slice(0, 5).map((row, i) => (
                    <tr key={i}>
                      <td className="max-w-[15rem] break-words px-3 py-3 [overflow-wrap:anywhere]">{row.name}</td>
                      <td className="hidden max-w-[8rem] break-all p-3 text-muted-foreground sm:table-cell">{row.sku || "—"}</td>
                      <td className="p-2 text-right">{formatMoney(row.price, currency)}</td>
                      <td className="p-3 text-right">{row.stock ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {/* Warnings */}
          {warnings.length > 0 && !importResult && (
            <div className="rounded-md border border-yellow-500/40 bg-yellow-500/10 p-3">
              <div className="flex gap-2 mb-2">
                <AlertTriangle className="h-4 w-4 text-yellow-600 dark:text-yellow-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs font-medium text-yellow-600 dark:text-yellow-400">
                  {warnings.length} warning{warnings.length !== 1 ? "s" : ""}
                </p>
              </div>
              <ul className="text-xs text-yellow-600 dark:text-yellow-400 space-y-1 ml-6 max-h-20 overflow-y-auto">
                {warnings.slice(0, 5).map((warning, idx) => (
                  <li key={idx}>• {warning}</li>
                ))}
                {warnings.length > 5 && (
                  <li>• ... and {warnings.length - 5} more</li>
                )}
              </ul>
            </div>
          )}

          {/* Errors */}
          {errors.length > 0 && (
            <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3">
              <div className="flex gap-2 mb-2">
                <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {errors.length} error{errors.length !== 1 ? "s" : ""} found · review details
                </p>
              </div>
              <ul className="text-xs text-red-600 dark:text-red-400 space-y-1 ml-6 max-h-20 overflow-y-auto">
                {errors.slice(0, 5).map((error, idx) => (
                  <li key={idx}>• {error}</li>
                ))}
                {errors.length > 5 && (
                  <li>• ... and {errors.length - 5} more</li>
                )}
              </ul>
            </div>
          )}

          {/* Success */}
          {importResult && (
            <div role="status" className="rounded-md border border-green-500/40 bg-green-500/10 p-3 space-y-2">
              <div className="flex gap-2">
                <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-green-800 dark:text-green-300">
                  <p className="font-semibold">{errors.length ? "Finished with issues to review" : "Import complete"}</p>
                  <ul className="mt-1 space-y-0.5">
                    <li>• {importResult.imported} products imported</li>
                    {importResult.updated > 0 && <li>• {importResult.updated} products updated</li>}
                    {importResult.skipped > 0 && <li>• {importResult.skipped} rows skipped</li>}
                    {(importResult.categoriesCreated?.length ?? 0) > 0 && (
                      <li>• {importResult.categoriesCreated.length} categories created: {importResult.categoriesCreated.slice(0, 3).join(", ")}{importResult.categoriesCreated.length > 3 ? "..." : ""}</li>
                    )}
                  </ul>
                </div>
              </div>
            </div>
          )}

          </section>
          {!importResult && <aside className="min-w-0 space-y-4">
          {/* Import Options */}
          {parseResult?.data && !importResult && (
            <div className="rounded-xl border p-4 space-y-3">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Import Options</p>
              
              {/* Target Category Selector */}
              {categories.length > 0 && (
                <div className="space-y-1">
                  <label className="flex items-center gap-2 text-xs">
                    <Folder className="h-3 w-3 text-green-500" />
                    <span className="font-medium">Import all products to category:</span>
                  </label>
                  <select
                    value={options.targetCategoryId || ''}
                    onChange={(e) => { setReviewed(false); setOptions({ 
                      ...options, 
                      targetCategoryId: e.target.value || undefined,
                      // Disable auto-create/suggest when target category is selected
                      autoCreateCategories: e.target.value ? false : options.autoCreateCategories,
                      autoSuggestCategories: e.target.value ? false : options.autoSuggestCategories,
                    }); }}
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-600 rounded-md bg-white dark:bg-slate-800"
                    disabled={loadingCategories || isLoading}
                  >
                    <option value="">Use category from CSV (or auto-detect)</option>
                    {categories.map((cat) => (
                      <option key={cat._id} value={cat._id}>
                        📁 {cat.name}
                      </option>
                    ))}
                  </select>
                  {options.targetCategoryId && (
                    <p className="text-xs text-green-600 dark:text-green-400">
                      ✓ All {parseResult.validRows} products will be imported to this category
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-xs cursor-pointer ${options.targetCategoryId ? 'opacity-50' : ''}`}>
                  <input
                    type="checkbox"
                    checked={options.autoCreateCategories}
                    onChange={(e) => { setReviewed(false); setOptions({ ...options, autoCreateCategories: e.target.checked }); }}
                    className="rounded border-slate-300"
                    disabled={!!options.targetCategoryId || isLoading}
                  />
                  <FolderPlus className="h-3 w-3 text-blue-500" />
                  <span>Auto-create categories from CSV</span>
                </label>
                <label className={`flex items-center gap-2 text-xs cursor-pointer ${options.targetCategoryId ? 'opacity-50' : ''}`}>
                  <input
                    type="checkbox"
                    checked={options.autoSuggestCategories}
                    onChange={(e) => { setReviewed(false); setOptions({ ...options, autoSuggestCategories: e.target.checked }); }}
                    className="rounded border-slate-300"
                    disabled={!!options.targetCategoryId || isLoading}
                  />
                  <Sparkles className="h-3 w-3 text-purple-500" />
                  <span>Auto-suggest categories by product name</span>
                </label>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.updateExisting}
                    disabled={isLoading}
                    onChange={(e) => { setReviewed(false); setOptions({ ...options, updateExisting: e.target.checked }); }}
                    className="rounded border-slate-300"
                  />
                  <span>Update existing products (by SKU/barcode)</span>
                </label>
              </div>
            </div>
          )}
            {!importResult && <div className="space-y-2 rounded-xl border bg-muted/30 p-4">
              <h3 className="text-sm font-semibold">CSV templates</h3>
              <p className="text-xs text-muted-foreground">Keep barcodes as text to preserve leading zeros.</p>
            <Button
              size="sm"
              variant="outline"
              onClick={handleDownloadTemplate}
              className="w-full"
            >
              <Download className="h-4 w-4 mr-2" />
              Download full template
              </Button>
          <Button type="button" variant="outline" className="w-full min-h-11" onClick={() => downloadCSV(BASIC_PRODUCT_CSV, "smartduka-starter-products.csv")} disabled={isLoading || parsing}>
            Download starter template
          </Button>
            </div>}
          </aside>}
        </div>
        <div className="max-h-[45dvh] shrink-0 overflow-y-auto space-y-3 border-t bg-background px-5 py-4 sm:px-7">
          {isLoading || parsing ? (
            <ImportProgress reading={parsing} count={parseResult?.data?.length ?? 0} />
          ) : <>
          {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
          {!!parseResult?.data?.length && !importResult && <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} disabled={isLoading} className="mt-1" />
            <span>I reviewed the file and import options.{errors.length > 0 ? ' I understand only valid rows will be submitted.' : ''}{options.updateExisting ? ' Existing matching products may be updated.' : ''}</span>
          </label>}
          {/* Actions */}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={close}
              className="min-h-11 px-3 sm:px-6"
              disabled={isLoading}
            >
              {importResult ? <CheckCircle className="h-4 w-4 mr-2" /> : <X className="h-4 w-4 mr-2" />}
              {importResult ? "Done" : "Cancel"}
            </Button>
            {!!parseResult?.data?.length && !importResult && <Button
              size="sm"
              onClick={handleImport}
              disabled={!parseResult?.data?.length || !reviewed || isLoading || parsing || !!importResult}
              className="min-h-11 px-3 sm:px-6"
            >
              Import {parseResult.data.length} {parseResult.data.length === 1 ? "Product" : "Products"}
            </Button>}
          </div>
          </>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Icon component for download
function Download({ className }: { className: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}
