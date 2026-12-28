'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useToast } from '@/lib/use-toast';
import { ToastContainer } from '@/components/toast-container';
import { AuthGuard } from '@/components/auth-guard';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Badge,
} from '@smartduka/ui';
import {
  MessageCircle,
  Send,
  Search,
  CheckCheck,
  ArrowLeft,
  Inbox,
  Store,
  Clock,
  AlertTriangle,
} from 'lucide-react';
import { cn } from '@smartduka/ui';
import {
  Conversation,
  Message,
  getSuperAdminConversations,
  getSupportEmailHealth,
  SupportEmailHealth,
  sendSuperAdminMessage,
  getSuperAdminMessages,
  markSuperAdminMessagesRead,
  updateConversation,
} from '@/lib/messaging-api';

function SuperAdminInboxContent() {
  const { user, token } = useAuth();
  const { toasts, toast, dismiss } = useToast();
  
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConversation, setSelectedConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [newMessage, setNewMessage] = useState('');
  const [listError, setListError] = useState(false);
  const [emailHealth, setEmailHealth] = useState<SupportEmailHealth | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [threadError, setThreadError] = useState(false);
  const selection = useRef<string | null>(null);
  const requestVersion = useRef(0);
  const sendLock = useRef(false);
  const listLock = useRef(false);
  const deepLinkHandled = useRef(false);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPages, setHistoryPages] = useState(1);
  const historyPageRef = useRef(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const value = await getSupportEmailHealth(token);
        if (active) { setEmailHealth(value); setHealthError(false); }
      } catch { if (active) setHealthError(true); }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token]);

  // Load conversations
  const loadConversations = useCallback(async () => {
    if (!token || listLock.current) return;
    listLock.current = true;
    try {
      const data = await getSuperAdminConversations(token, {
        page, limit: 20,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        priority: priorityFilter !== 'all' ? priorityFilter : undefined,
      });
      setConversations(data.conversations);
      setPages(data.pages || 1);
      setListError(false);
    } catch (err: any) {
      setListError(true);
    } finally {
      setLoading(false);
      listLock.current = false;
    }
  }, [token, page, statusFilter, priorityFilter, toast]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  const chooseConversation = (conversation: Conversation | null) => {
    selection.current = conversation?._id ?? null;
    requestVersion.current++;
    setSelectedConversation(conversation);
    setMessages([]);
    historyPageRef.current = 1;
    setHistoryPage(1);
    setHistoryPages(1);
    setNewMessage('');
    setThreadError(false);
  };

  const loadMessages = useCallback(async (conversationId: string, silent = false) => {
    if (!token || sendLock.current || selection.current !== conversationId) return;
    const version = ++requestVersion.current;
    if (!silent) setMessagesLoading(true);
    try {
      const data = await getSuperAdminMessages(token, conversationId, { page: historyPageRef.current });
      if (version !== requestVersion.current || selection.current !== conversationId) return;
      setMessages(previous => previous.length === data.messages.length && previous.every((m,i) => m._id === data.messages[i]._id && m.status === data.messages[i].status && m.supportEmailState === data.messages[i].supportEmailState) ? previous : data.messages);
      setSelectedConversation(data.conversation);
      setHistoryPages(data.pages || 1);
      setThreadError(false);
      if (historyPageRef.current === 1 && !document.hidden && data.conversation.unreadCountSuperAdmin > 0) {
        await markSuperAdminMessagesRead(token, conversationId);
        if (selection.current === conversationId) setConversations(prev => prev.map(c => c._id === conversationId ? { ...c, unreadCountSuperAdmin: 0 } : c));
      }
    } catch {
      if (version === requestVersion.current) setThreadError(true);
    } finally {
      if (version === requestVersion.current) setMessagesLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (selectedConversation?._id) void loadMessages(selectedConversation._id);
  }, [selectedConversation?._id, loadMessages]);

  // Authenticated HTTP polling instead of trusting socket room claims.
  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return;
      void loadConversations();
      if (selection.current && historyPageRef.current === 1) void loadMessages(selection.current, true);
    };
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [loadConversations, loadMessages]);

  useEffect(() => {
    if (!token || deepLinkHandled.current) return;
    const id = new URLSearchParams(window.location.search).get('conversation');
    if (!id || !/^[0-9a-f]{24}$/i.test(id)) return;
    deepLinkHandled.current = true;
    void getSuperAdminMessages(token, id).then(data => {
      if (!selection.current) chooseConversation(data.conversation);
    }).catch(() => toast({ type: 'error', title: 'Ticket unavailable', message: 'Sign in with the correct account or open your support list.' }));
  }, [token, toast]);

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Send message
  const handleSendMessage = async () => {
    if (!token || !selectedConversation || !newMessage.trim() || sendLock.current) return;
    sendLock.current = true;
    requestVersion.current++;
    
    setSending(true);
    try {
      const message = await sendSuperAdminMessage(token, {
        conversationId: selectedConversation._id,
        content: newMessage.trim(),
      });
      if (selection.current === selectedConversation._id) {
        setMessages(prev => prev.some(m => m._id === message._id) ? prev : [...prev, message]);
        setNewMessage('');
      }
      inputRef.current?.focus();
      
      // Update conversation preview
      setConversations(prev =>
        prev.map(c =>
          c._id === selectedConversation._id
            ? { ...c, lastMessagePreview: newMessage.trim(), lastMessageAt: new Date().toISOString() }
            : c
        )
      );
    } catch (err: any) {
      toast({ type: 'error', title: 'Failed to send message', message: err.message });
    } finally {
      sendLock.current = false;
      setSending(false);
      if (selection.current) void loadMessages(selection.current, true);
      void loadConversations();
    }
  };

  // Update conversation status
  const handleUpdateStatus = async (status: string) => {
    if (!token || !selectedConversation) return;
    try {
      const updated = await updateConversation(token, selectedConversation._id, { status });
      setSelectedConversation(updated);
      setConversations(prev =>
        prev.map(c => c._id === updated._id ? updated : c)
      );
      toast({ type: 'success', title: `Conversation marked as ${status}` });
    } catch (err: any) {
      toast({ type: 'error', title: 'Failed to update', message: err.message });
    }
  };

  // Filter conversations
  const filteredConversations = conversations.filter(c =>
    c.subject.toLowerCase().includes(searchQuery.toLowerCase()) ||
    c.lastMessagePreview?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Stats
  const openCount = conversations.filter(c => c.status === 'open').length;
  const urgentCount = conversations.filter(c => c.priority === 'urgent' || c.priority === 'high').length;
  const totalUnread = conversations.reduce((sum, c) => sum + c.unreadCountSuperAdmin, 0);

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'open': return 'bg-green-500';
      case 'pending': return 'bg-yellow-500';
      case 'resolved': return 'bg-blue-500';
      case 'closed': return 'bg-gray-500';
      default: return 'bg-gray-500';
    }
  };

  const getPriorityBadge = (priority: string) => {
    switch (priority) {
      case 'urgent': return <Badge variant="destructive">Urgent</Badge>;
      case 'high': return <Badge className="bg-orange-500">High</Badge>;
      default: return null;
    }
  };

  const formatTime = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    
    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return date.toLocaleDateString();
  };

  return (
    <main className="bg-background min-h-screen">
      <ToastContainer toasts={toasts} onDismiss={dismiss} />
      
      <div className="p-3 sm:p-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-primary/10">
              <Inbox className="h-6 w-6 text-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-bold">Support Inbox</h1>
              <p className="text-sm text-muted-foreground">
                Manage support requests, follow-ups and replies
              </p>
            </div>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span>Counts below reflect the current page and filters.</span><a href="/super-admin/support" className="underline">Legacy formal tickets</a><Button variant="outline" size="sm" onClick={loadConversations}>Refresh</Button></div>
        <section aria-label="Support email health" className="mb-4 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Email notification health</h2>
          {healthError ? <p role="alert" className="text-sm text-destructive">Unable to confirm notification health. Check again before relying on email alerts.</p> : !emailHealth ? <p className="text-sm text-muted-foreground">Checking notification health…</p> : <>
            <p className="mt-1 text-sm">{!emailHealth.enabled ? 'Email notifications are disabled.' : !emailHealth.recipientConfigured || !emailHealth.providerReady || !emailHealth.dispatchStartConfigured ? 'Email notifications are configured incompletely. Review settings.' : 'Email worker enabled; recipient and provider configured. Actual delivery requires provider evidence.'}</p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 text-sm">
              {[
                ['Queued / sending', (emailHealth.counts.queued || 0) + (emailHealth.counts.sending || 0)],
                ['Provider accepted', emailHealth.counts.accepted || 0],
                ['Reported delivered', emailHealth.counts.delivered || 0],
                ['Needs review', (emailHealth.counts.unconfirmed || 0) + (emailHealth.counts.failed || 0)],
                ['Historical alerts held', emailHealth.counts.held || 0],
              ].map(([label, value]) => <div key={label} className="min-w-0 rounded-lg bg-muted p-2"><p className="text-xs text-muted-foreground">{label}</p><p className="text-lg font-semibold">{value}</p></div>)}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Checked {new Date(emailHealth.asOf).toLocaleString()} · <a href="/super-admin/emails" className="underline">Email audit log</a></p>
          </>}
        </section>
        {/* Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          <Card>
            <CardContent className="pt-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-green-500/10">
                  <MessageCircle className="h-5 w-5 text-green-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{openCount}</p>
                  <p className="text-xs text-muted-foreground">Open</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-red-500/10">
                  <AlertTriangle className="h-5 w-5 text-red-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{urgentCount}</p>
                  <p className="text-xs text-muted-foreground">High Priority</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-blue-500/10">
                  <Inbox className="h-5 w-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{totalUnread}</p>
                  <p className="text-xs text-muted-foreground">Unread</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Main Content */}
        <div className="grid min-w-0 grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-6 lg:min-h-[560px] lg:h-[calc(100dvh-300px)]">
          {/* Conversations List */}
          <Card className={cn("lg:col-span-1 min-w-0 min-h-0 flex-col overflow-hidden max-h-[65dvh] lg:max-h-none", selectedConversation ? "hidden lg:flex" : "flex")}>
            <CardHeader className="pb-3 flex-shrink-0">
              <div className="space-y-2">
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search this page…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10"
                  />
                </div>
                <div className="flex gap-2">
                  <select
                    value={statusFilter}
                    onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }}
                    className="flex-1 px-2 py-1 border rounded text-xs bg-background"
                  >
                    <option value="all">All Status</option>
                    <option value="open">Open</option>
                    <option value="pending">Pending</option>
                    <option value="resolved">Resolved</option>
                  </select>
                  <select
                    value={priorityFilter}
                    onChange={(e) => { setPage(1); setPriorityFilter(e.target.value); }}
                    className="flex-1 px-2 py-1 border rounded text-xs bg-background"
                  >
                    <option value="all">All Priority</option>
                    <option value="urgent">Urgent</option>
                    <option value="high">High</option>
                    <option value="normal">Normal</option>
                  </select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex-1 overflow-y-auto p-0">
              {listError && <div role="alert" className="p-3 text-sm text-destructive">Support list unavailable. <button type="button" onClick={loadConversations} className="underline">Retry</button></div>}
              {loading ? (
                <div className="p-4 text-center text-muted-foreground">Loading...</div>
              ) : filteredConversations.length === 0 ? (
                <div className="p-8 text-center">
                  <MessageCircle className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                  <p className="text-muted-foreground">No conversations</p>
                </div>
              ) : (
                <div className="divide-y">
                  {filteredConversations.map((conversation) => (
                    <button
                      key={conversation._id}
                      onClick={() => chooseConversation(conversation)}
                      className={cn(
                        'w-full p-4 text-left hover:bg-muted transition-colors',
                        selectedConversation?._id === conversation._id && 'bg-primary/10 border-l-4 border-primary'
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <div className={cn('w-2 h-2 rounded-full mt-2', getStatusColor(conversation.status))} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-medium truncate">{conversation.subject}</p>
                            {conversation.unreadCountSuperAdmin > 0 && (
                              <Badge variant="destructive" className="h-5 w-5 p-0 text-xs flex items-center justify-center">
                                {conversation.unreadCountSuperAdmin}
                              </Badge>
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground truncate">
                            {conversation.lastMessagePreview || 'No messages yet'}
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <Store className="h-3 w-3 text-muted-foreground" />
                            <span className="text-xs text-muted-foreground truncate">
                              Shop ID: {conversation.shopId.toString().slice(-6)}
                            </span>
                            {getPriorityBadge(conversation.priority)}
                          </div>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          <div className="flex items-center justify-between border-t p-2 text-xs"><Button variant="ghost" size="sm" disabled={page<=1} onClick={() => setPage(p=>p-1)}>Previous</Button><span>Page {page} of {pages}</span><Button variant="ghost" size="sm" disabled={page>=pages} onClick={() => setPage(p=>p+1)}>Next</Button></div>
          </Card>

          {/* Chat Area */}
          <Card className={cn("lg:col-span-2 min-w-0 min-h-[60dvh] flex-col overflow-hidden", selectedConversation ? "flex" : "hidden lg:flex")}>
            {selectedConversation ? (
              <>
                {/* Chat Header */}
                <CardHeader className="pb-3 flex-shrink-0 border-b">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="lg:hidden"
                        onClick={() => chooseConversation(null)}
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </Button>
                      <div>
                        <CardTitle className="text-base sm:text-lg break-words [overflow-wrap:anywhere]">{selectedConversation.subject}</CardTitle>
                        <CardDescription className="flex flex-wrap items-center gap-2">
                          <span className={cn('w-2 h-2 rounded-full', getStatusColor(selectedConversation.status))} />
                          <span className="capitalize">{selectedConversation.status}</span>
                          <span>•</span>
                          <span className="capitalize">{selectedConversation.type}</span>
                          <a className="underline text-primary" href={'/super-admin/shops/' + selectedConversation.shopId}>View shop</a>
                        </CardDescription>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedConversation.status === 'open' && (
                        <Button size="sm" variant="outline" onClick={() => handleUpdateStatus('pending')}>
                          Mark Pending
                        </Button>
                      )}
                      {selectedConversation.status !== 'resolved' && selectedConversation.status !== 'closed' && (
                        <Button size="sm" variant="outline" onClick={() => handleUpdateStatus('resolved')}>
                          Resolve
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>

                {/* Messages */}
                <CardContent className="flex-1 min-h-0 max-h-[55dvh] lg:max-h-none overflow-y-auto p-3 sm:p-4 space-y-4">
                  {threadError && <p role="alert" className="text-sm text-destructive">Could not refresh messages. <button className="underline" onClick={() => selectedConversation && loadMessages(selectedConversation._id)}>Retry</button></p>}
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                    <Button variant="ghost" size="sm" disabled={historyPage >= historyPages} onClick={() => { if (selection.current) { historyPageRef.current++; setHistoryPage(historyPageRef.current); void loadMessages(selection.current); } }}>Older messages</Button>
                    <span>History {historyPage} / {historyPages}</span>
                    <Button variant="ghost" size="sm" disabled={historyPage <= 1} onClick={() => { if (selection.current) { historyPageRef.current--; setHistoryPage(historyPageRef.current); void loadMessages(selection.current); } }}>Newer messages</Button>
                  </div>
                  {messagesLoading ? (
                    <div className="text-center text-muted-foreground py-8">Loading messages...</div>
                  ) : messages.length === 0 ? (
                    <div className="text-center text-muted-foreground py-8">
                      <MessageCircle className="h-12 w-12 mx-auto mb-4 opacity-50" />
                      <p>No messages yet</p>
                    </div>
                  ) : (
                    messages.map((message) => (
                      <div
                        key={message._id}
                        className={cn(
                          'flex',
                          message.senderType === 'super_admin' ? 'justify-end' : 'justify-start'
                        )}
                      >
                        <div
                          className={cn(
                            'min-w-0 max-w-[90%] sm:max-w-[80%] rounded-xl px-4 py-2',
                            message.senderType === 'super_admin'
                              ? 'bg-primary text-primary-foreground'
                              : message.senderType === 'system'
                              ? 'bg-muted text-muted-foreground text-center w-full'
                              : 'bg-muted text-foreground'
                          )}
                        >
                          {(message.senderType === 'admin' || message.senderType === 'cashier') && (
                            <p className="text-xs font-semibold mb-1 text-foreground">Shop owner</p>
                          )}
                          <p className="text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.content}</p>
                          {message.supportEmailState && <p className="mt-1 text-xs opacity-80">Email: {message.supportEmailState === "accepted" ? "provider accepted" : message.supportEmailState === "delivered" ? "provider reports delivered" : message.supportEmailState === "unconfirmed" || message.supportEmailState === "failed" ? "needs review" : message.supportEmailState}</p>}
                          <div className="flex items-center justify-end gap-1 mt-1">
                            <span className="text-xs opacity-70">
                              {formatTime(message.createdAt)}
                            </span>
                            {message.senderType === 'super_admin' && message.status === 'read' && (
                              <CheckCheck className="h-3 w-3 opacity-70" />
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                  <div ref={messagesEndRef} />
                </CardContent>

                {/* Message Input */}
                <div className="p-4 border-t flex-shrink-0">
                  <div className="flex gap-2">
                    <Input
                      ref={inputRef}
                      maxLength={10000}
                      aria-label="Support message"
                      placeholder="Type your reply..."
                      value={newMessage}
                      onChange={(e) => setNewMessage(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSendMessage()}
                      disabled={sending || historyPage !== 1 || selectedConversation.status === 'closed'}
                    />
                    <Button
                      aria-label="Send support message"
                      onClick={handleSendMessage}
                      disabled={!newMessage.trim() || sending || historyPage !== 1 || selectedConversation.status === 'closed'}
                    >
                      <Send className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <MessageCircle className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
                  <p className="text-lg font-medium">Select a conversation</p>
                  <p className="text-muted-foreground">Choose a conversation to view and respond</p>
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>
    </main>
  );
}

export default function SuperAdminInboxPage() {
  return (
    <AuthGuard requiredRole="super_admin">
      <SuperAdminInboxContent />
    </AuthGuard>
  );
}
