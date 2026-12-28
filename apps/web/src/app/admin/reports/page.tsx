'use client';

import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@smartduka/ui';
import { BranchPerformanceReport } from '@/components/branch-performance-report';
import { BranchStockSharing } from '@/components/branch-stock-sharing';
import { BarChart3, Send, FileText } from 'lucide-react';
import { BusinessReportArchive } from '@/components/business-report-archive';
import { AuthGuard } from '@/components/auth-guard';
import { ToastContainer } from '@/components/toast-container';
import { useToast } from '@/lib/use-toast';

function AdminReportsContent() {
  const { toasts, dismiss } = useToast();
  const [activeTab, setActiveTab] = useState('business');

  return (
    <main className="bg-background py-6">
      <ToastContainer toasts={toasts} onDismiss={dismiss} />
      <div className="container">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold">Reports & Analytics</h1>
          <p className="text-muted-foreground">Business reports, branch performance and stock transfers</p>
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList className="grid h-auto w-full grid-cols-3">
            <TabsTrigger value="business" className="gap-1 whitespace-normal text-xs sm:text-sm"><FileText className="hidden sm:block h-4 w-4"/>Business reports</TabsTrigger>
            <TabsTrigger value="performance" className="gap-1 whitespace-normal text-xs sm:text-sm">
              <BarChart3 className="h-4 w-4" />
              Branch Performance
            </TabsTrigger>
            <TabsTrigger value="stock-sharing" className="gap-1 whitespace-normal text-xs sm:text-sm">
              <Send className="h-4 w-4" />
              Stock Sharing
            </TabsTrigger>
          </TabsList>

          <TabsContent value="business"><BusinessReportArchive/></TabsContent>
          {/* Performance Tab */}
          <TabsContent value="performance" className="space-y-4">
            <BranchPerformanceReport />
          </TabsContent>

          {/* Stock Sharing Tab */}
          <TabsContent value="stock-sharing" className="space-y-4">
            <BranchStockSharing />
          </TabsContent>
        </Tabs>
      </div>
    </main>
  );
}

export default function AdminReportsPage(){return <AuthGuard requiredRole="admin"><AdminReportsContent/></AuthGuard>;}
