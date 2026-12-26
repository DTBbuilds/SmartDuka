'use client';

import { OperationProgress } from "@/components/operation-progress";
import { useState } from 'react';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@smartduka/ui';
import { Plus, FolderPlus, Scan, AlertCircle, CheckCircle2, Info, Camera } from 'lucide-react';
import { CategorySelectWithCreate } from './category-select-with-create';
import { BarcodeScannerUnified } from './barcode-scanner-unified';
import { ProductImageUpload } from './product-image-upload';
import BusinessTypeProductFields from './inventory/business-type-product-fields';
import { formatMoney } from '@/lib/currency';

interface Category {
  _id: string;
  name: string;
  slug: string;
}

interface QuickAddProductFormProps {
  categories: Category[];
  onSubmit: (product: {
    name: string;
    sku: string;
    barcode: string;
    price: number;
    cost: number;
    stock: number;
    categoryId: string;
    image?: string;
    [key: string]: any;
  }) => Promise<void>;
  onCategoryCreated?: (category: Category) => void;
  token: string;
  isLoading?: boolean;
  businessTypeConfig?: any;
  currency?: string;
  firstProductSetup?: boolean;
}

export function QuickAddProductForm({ categories, onSubmit, onCategoryCreated, token, isLoading = false, businessTypeConfig, currency, firstProductSetup = false }: QuickAddProductFormProps) {
  const [formData, setFormData] = useState({
    name: '',
    sku: '',
    barcode: '',
    price: 0,
    cost: 0,
    stock: 0,
    categoryId: '',
    image: '',
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [businessTypeFields, setBusinessTypeFields] = useState<Record<string, any>>({});

  const margin = formData.price > 0 && formData.cost > 0
    ? ((formData.price - formData.cost) / formData.price * 100).toFixed(1)
    : 0;

  // Handle barcode scanned from scanner modal
  const handleBarcodeScanned = (barcode: string) => {
    setReviewed(false);
    setFormData(prev => ({ ...prev, barcode }));
    setIsScannerOpen(false);
  };

  // User-friendly validation with field-specific errors
  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};
    
    if (!formData.name.trim()) {
      errors.name = 'Please enter a product name so customers can identify it';
    }
    
    if (!Number.isFinite(formData.price) || formData.price <= 0) {
      errors.price = 'Please set a selling price greater than zero';
    }
    
    if (!Number.isFinite(formData.stock) || formData.stock < 0) {
      errors.stock = 'Stock quantity cannot be negative';
    }
    
    if (!Number.isFinite(formData.cost) || formData.cost < 0) {
      errors.cost = 'Cost cannot be negative or invalid';
    }
    
    setFieldErrors(errors);
    
    if (Object.keys(errors).length > 0) {
      // Set general error with friendly message
      const errorCount = Object.keys(errors).length;
      setError(`Please fix ${errorCount} ${errorCount === 1 ? 'issue' : 'issues'} below to add your product`);
      return false;
    }
    
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isLoading) return;
    setError('');
    setFieldErrors({});

    // Validate with user-friendly messages
    if (!validateForm()) {
      return;
    }

    if (firstProductSetup && !reviewed) { setReviewed(true); return; }
    try {
      setIsSubmitting(true);
      await onSubmit({ ...formData, ...businessTypeFields });
      
      // Reset form
      setFormData({
        name: '',
        sku: '',
        barcode: '',
        price: 0,
        cost: 0,
        stock: 0,
        categoryId: '',
        image: '',
      });
      setFieldErrors({});
      setBusinessTypeFields({});
      setReviewed(false);
    } catch (err: any) {
      // Parse backend errors into user-friendly messages
      const message = err?.message || 'Failed to add product';
      if (message.includes('duplicate') || message.includes('already exists')) {
        setError('A product with this name or barcode already exists. Please use a different name or barcode.');
      } else if (message.includes('category')) {
        setFieldErrors({ categoryId: 'The selected category is no longer available. Please choose another.' });
        setError('There was an issue with the category. Please select a different one.');
      } else {
        setError(`Unable to add product: ${message}. Please try again.`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Card className="border-primary/30 bg-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plus className="h-5 w-5" />
          Quick Add Product
        </CardTitle>
        <CardDescription>
          {firstProductSetup ? 'Start with a name, price and available stock. Add other details when needed.' : 'Add a product to your catalogue.'}
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} onChangeCapture={() => setReviewed(false)} className="space-y-4">
          {/* Error message - User friendly */}
          {error && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="h-5 w-5 text-red-500 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-red-800 dark:text-red-200">{error}</p>
                  <p className="text-xs text-red-600 dark:text-red-400 mt-1">Check the highlighted fields below</p>
                </div>
              </div>
            </div>
          )}

          {firstProductSetup && <p className="text-sm font-semibold text-primary">Step 1 · Product basics</p>}
          {/* Grid layout - responsive */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Product Name */}
            <div className="space-y-2">
              <Label htmlFor="product-name" className="text-sm font-medium">
                Product Name *
              </Label>
              <Input
                id="product-name"
                placeholder="e.g., Coca Cola 500ml"
                value={formData.name}
                onChange={(e) => {
                  setFormData({ ...formData, name: e.target.value });
                  if (fieldErrors.name) setFieldErrors(prev => ({ ...prev, name: '' }));
                }}
                disabled={isSubmitting || isLoading}
                aria-label="Product name"
                className={fieldErrors.name ? 'border-red-500 focus:ring-red-500' : ''}
              />
              {fieldErrors.name && (
                <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1">
                  <Info className="h-3 w-3" />
                  {fieldErrors.name}
                </p>
              )}
            </div>

            {/* Selling Price */}
            <div className="space-y-2">
              <Label htmlFor="product-price" className="text-sm font-medium">
                Selling Price{currency ? ` (${currency})` : ''} *
              </Label>
              <Input
                id="product-price"
                type="number"
                placeholder="0.00"
                value={formData.price || ''}
                onChange={(e) => {
                  setFormData({ ...formData, price: parseFloat(e.target.value) || 0 });
                  if (fieldErrors.price) setFieldErrors(prev => ({ ...prev, price: '' }));
                }}
                disabled={isSubmitting || isLoading}
                step="0.01"
                min="0"
                aria-label="Selling price"
                className={fieldErrors.price ? 'border-red-500 focus:ring-red-500' : ''}
              />
              {fieldErrors.price && (
                <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1">
                  <Info className="h-3 w-3" />
                  {fieldErrors.price}
                </p>
              )}
            </div>

            {/* Stock Quantity */}
            <div className="space-y-2">
              <Label htmlFor="product-stock" className="text-sm font-medium">
                Stock Quantity *
              </Label>
              <Input
                id="product-stock"
                type="number"
                placeholder="0"
                value={formData.stock || ''}
                onChange={(e) => {
                  setFormData({ ...formData, stock: parseInt(e.target.value) || 0 });
                  if (fieldErrors.stock) setFieldErrors(prev => ({ ...prev, stock: '' }));
                }}
                disabled={isSubmitting || isLoading}
                min="0"
                aria-label="Stock quantity"
                className={fieldErrors.stock ? 'border-red-500 focus:ring-red-500' : ''}
              />
              {fieldErrors.stock && (
                <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1">
                  <Info className="h-3 w-3" />
                  {fieldErrors.stock}
                </p>
              )}
            </div>

            {/* Barcode with Scan Button */}
            <div className="space-y-2">
              <Label htmlFor="product-barcode" className="text-sm font-medium">
                Barcode (Scannable)
              </Label>
              <div className="flex gap-2">
                <Input
                  id="product-barcode"
                  placeholder="Scan or type barcode"
                  value={formData.barcode}
                  onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                  disabled={isSubmitting || isLoading}
                  aria-label="Product Barcode"
                  className={`flex-1 ${formData.barcode ? 'border-green-500' : ''}`}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsScannerOpen(true)}
                  disabled={isSubmitting || isLoading}
                  title="Open barcode scanner"
                  className="gap-2"
                >
                  <Camera className="h-4 w-4" />
                  <span className="hidden sm:inline">Scan</span>
                </Button>
              </div>
              {formData.barcode && (
                <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" />
                  Barcode captured: {formData.barcode}
                </p>
              )}
            </div>

          </div>
          <details open={!firstProductSetup || !!fieldErrors.categoryId || !!fieldErrors.cost} className="rounded-lg border p-3">
            <summary className="cursor-pointer font-medium text-sm">{firstProductSetup ? 'Step 2 · Additional details (optional)' : 'Additional product details (optional)'}</summary>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 mt-4">
            {/* SKU */}
            <div className="space-y-2">
              <Label htmlFor="product-sku" className="text-sm font-medium">
                SKU (Internal Code)
              </Label>
              <Input
                id="product-sku"
                placeholder="e.g., SKU-001"
                value={formData.sku}
                onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                disabled={isSubmitting || isLoading}
                aria-label="Product SKU"
              />
            </div>

            {/* Cost Price */}
            <div className="space-y-2">
              <Label htmlFor="product-cost" className="text-sm font-medium">
                Cost Price{currency ? ` (${currency})` : ''} (optional)
              </Label>
              <Input
                id="product-cost"
                type="number"
                placeholder="0.00"
                value={formData.cost || ''}
                onChange={(e) => setFormData({ ...formData, cost: parseFloat(e.target.value) || 0 })}
                disabled={isSubmitting || isLoading}
                step="0.01"
                min="0"
                aria-label="Cost price"
              />
              {fieldErrors.cost && <p className="text-xs text-red-600">{fieldErrors.cost}</p>}
            </div>

            {/* Product Image */}
            <div className="space-y-2">
              <Label className="text-sm font-medium">Product Image</Label>
              <ProductImageUpload
                value={formData.image}
                onChange={(url) => { setReviewed(false); setFormData({ ...formData, image: url }); }}
                token={token}
                disabled={isSubmitting || isLoading}
                size="sm"
              />
            </div>

            {/* Category */}
            <div className="space-y-2">
              <Label htmlFor="product-category" className={`text-sm font-medium ${fieldErrors.categoryId ? 'text-red-600' : ''}`}>
                Category (optional)
              </Label>
              <div className={fieldErrors.categoryId ? 'ring-1 ring-red-500 rounded-md' : ''}>
                <CategorySelectWithCreate
                  categories={categories}
                  value={formData.categoryId}
                  onChange={(categoryId) => {
                    setReviewed(false);
                    setFormData({ ...formData, categoryId });
                    if (fieldErrors.categoryId) setFieldErrors(prev => ({ ...prev, categoryId: '' }));
                  }}
                  onCategoryCreated={onCategoryCreated}
                  token={token}
                  disabled={isSubmitting || isLoading}
                  placeholder={categories.length === 0 ? 'Create your first category' : 'Select or create category'}
                />
              </div>
              {fieldErrors.categoryId ? (
                <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1">
                  <Info className="h-3 w-3" />
                  {fieldErrors.categoryId}
                </p>
              ) : categories.length === 0 ? (
                <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1">
                  <FolderPlus className="h-3 w-3" />
                  Tip: Create a category to organize your products
                </p>
              ) : null}
            </div>
            </div>
          </details>

          {/* Business-Type-Specific Fields */}
          {businessTypeConfig && (
            <BusinessTypeProductFields
              config={businessTypeConfig}
              productData={businessTypeFields}
              onChange={(field, value) => { setReviewed(false); setBusinessTypeFields(prev => ({ ...prev, [field]: value })); }}
              mode="create"
            />
          )}

          {/* Margin display */}
          {formData.price > 0 && formData.cost > 0 && (
            <div className="rounded-md bg-green-50 p-3 dark:bg-green-950">
              <p className="text-sm text-green-700 dark:text-green-200">
                <span className="font-semibold">Profit Margin:</span> {margin}%
                {' '}
                <span className="text-xs">
                  ({formatMoney(formData.price - formData.cost, currency)})
                </span>
              </p>
            </div>
          )}

          {firstProductSetup && <div className="rounded-xl border p-3 space-y-2" aria-live="polite">
            <p className="text-sm font-semibold text-primary">Step 3 · Review and save</p>
            {reviewed ? <>
              <p className="font-medium break-words">{formData.name}</p>
              <p className="text-sm">Selling price: {formatMoney(formData.price, currency)} · Stock: {formData.stock}</p>
              <p className="text-xs text-muted-foreground">Check your actual stock and all product details above. Confirm below to save.</p>
            </> : <p className="text-sm text-muted-foreground">Review the details before saving the product to your real catalogue.</p>}
          </div>}
          {isSubmitting && <OperationProgress label="Adding product to inventory" />}
          {/* Submit button */}
          <Button
            type="submit"
            disabled={isSubmitting || isLoading || !formData.name || formData.price <= 0}
            className="w-full h-11 font-semibold"
            aria-label={firstProductSetup && !reviewed ? "Review product" : "Add product"}
          >
            {isSubmitting || isLoading ? 'Adding...' : firstProductSetup ? reviewed ? 'Confirm and add product' : 'Review product' : 'Add Product'}
          </Button>

          {/* Helper text */}
          <p className="text-xs text-muted-foreground">
            * Required fields. Add actual stock before selling.
          </p>
        </form>

        {/* Barcode Scanner Modal */}
        <BarcodeScannerUnified
          isOpen={isScannerOpen}
          onClose={() => setIsScannerOpen(false)}
          onScan={handleBarcodeScanned}
        />
      </CardContent>
    </Card>
  );
}
