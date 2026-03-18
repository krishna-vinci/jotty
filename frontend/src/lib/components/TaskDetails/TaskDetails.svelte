<script lang="ts">
  import TaskTitle from './TaskTitle.svelte';
  import TaskDescription from './TaskDescription.svelte';
  import TaskDatePicker from './TaskDatePicker.svelte';
  import TaskLabelManager from './TaskLabelManager.svelte';
  import TaskAssigneeManager from './TaskAssigneeManager.svelte';
  import TaskReminderManager from './TaskReminderManager.svelte';
  import { Separator } from '$lib/components/ui/separator';
  import { Button } from '$lib/components/ui/button';
  import { CheckSquare, Trash2, ArrowRight } from 'lucide-svelte';

  // Task data structure coming from parent
  let { 
    task = {}, 
    allLabels = [], 
    allUsers = [],
    onUpdate,
    onAddLabel,
    onRemoveLabel,
    onAddAssignee,
    onRemoveAssignee,
    onAddReminder,
    onRemoveReminder,
    onDelete,
    onClose
  }: {
    task?: any;
    allLabels?: any[];
    allUsers?: any[];
    onUpdate?: (updatedTask: any) => void;
    onAddLabel?: (detail: { labelId: number }) => void;
    onRemoveLabel?: (detail: { labelId: number }) => void;
    onAddAssignee?: (detail: { userId: number }) => void;
    onRemoveAssignee?: (detail: { userId: number }) => void;
    onAddReminder?: (detail: { reminder: string }) => void;
    onRemoveReminder?: (detail: { reminderId: number }) => void;
    onDelete?: () => void;
    onClose?: () => void;
  } = $props();

  function updateTask(field: string, value: any) {
    const updatedTask = { ...task, [field]: value };
    if (onUpdate) onUpdate(updatedTask);
  }

  function handleLabelAdd(detail: { labelId: number }) {
    if (onAddLabel) onAddLabel(detail);
  }

  function handleLabelRemove(detail: { labelId: number }) {
    if (onRemoveLabel) onRemoveLabel(detail);
  }

  function handleAssigneeAdd(detail: { userId: number }) {
    if (onAddAssignee) onAddAssignee(detail);
  }

  function handleAssigneeRemove(detail: { userId: number }) {
    if (onRemoveAssignee) onRemoveAssignee(detail);
  }

  function handleReminderAdd(detail: { reminder: string }) {
    if (onAddReminder) onAddReminder(detail);
  }

  function handleReminderRemove(detail: { reminderId: number }) {
    if (onRemoveReminder) onRemoveReminder(detail);
  }

  function toggleStatus() {
    const newStatus = task.status === 'completed' ? 'pending' : 'completed';
    updateTask('status', newStatus);
  }
</script>

<div class="flex flex-col h-full w-full bg-transparent text-card-foreground">
  <!-- Header Actions -->
  <div class="flex items-start justify-between px-6 pt-6 pb-3">
    <div class="flex-1 mr-4">
      <div class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
        Inbox
      </div>
      <div class="-ml-3">
        <TaskTitle 
          title={task.content || 'Untitled Task'} 
          onUpdate={(detail) => updateTask('content', detail.title)} 
        />
      </div>
    </div>
    <div class="flex items-center gap-2 flex-shrink-0 mt-1">
      <Button 
        variant={task.status === 'completed' ? 'default' : 'default'} 
        size="sm"
        onclick={toggleStatus}
        class={task.status === 'completed' ? 'bg-green-600 hover:bg-green-700 text-white rounded-md h-8 px-3' : 'bg-blue-600 hover:bg-blue-700 text-white rounded-md h-8 px-3'}
      >
        <CheckSquare class="h-4 w-4 mr-2" />
        {task.status === 'completed' ? 'Completed' : 'Mark complete'}
      </Button>
      <Button variant="ghost" size="icon" class="h-8 w-8 rounded-md text-muted-foreground hover:bg-muted" onclick={() => onDelete && onDelete()}>
        <Trash2 class="h-4 w-4" />
      </Button>
      <Button variant="ghost" size="icon" class="h-8 w-8 rounded-md text-muted-foreground hover:bg-muted" onclick={() => onClose && onClose()}>
        <svg width="16" height="16" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="1" y1="1" x2="13" y2="13"/><line x1="13" y1="1" x2="1" y2="13"/></svg>
      </Button>
    </div>
  </div>

  <!-- Scrollable Content -->
  <!-- Tabs -->
  <div class="flex gap-6 border-b border-border/40 px-6 pt-1">
    <button class="text-[13px] font-medium text-foreground border-b-2 border-foreground pb-2.5 -mb-[1px]">Details</button>
    <button class="text-[13px] font-medium text-muted-foreground pb-2.5 hover:text-foreground transition-colors -mb-[1px]">Description</button>
    <button class="text-[13px] font-medium text-muted-foreground pb-2.5 hover:text-foreground transition-colors -mb-[1px]">Activity</button>
  </div>

  <!-- Scrollable Content -->
  <div class="flex-1 overflow-y-auto p-6 pt-5 space-y-6">
    
    <div class="grid gap-4">
      <TaskLabelManager 
        taskLabels={task.labels || []} 
        {allLabels}
        onAdd={handleLabelAdd}
        onRemove={handleLabelRemove}
      />
      
      <TaskAssigneeManager 
        taskAssignees={task.assignees || []} 
        {allUsers}
        onAdd={handleAssigneeAdd}
        onRemove={handleAssigneeRemove}
      />
      
      <TaskReminderManager 
        reminders={task.reminders || []}
        onAdd={handleReminderAdd}
        onRemove={handleReminderRemove}
      />
      
      <Separator class="my-2" />
      
      <div class="space-y-3">
        <TaskDatePicker 
          label="Due Date" 
          dateStr={task.due_date} 
          onUpdate={(detail) => updateTask('due_date', detail.date)}
        />
        <TaskDatePicker 
          label="Start Date" 
          dateStr={task.start_date} 
          onUpdate={(detail) => updateTask('start_date', detail.date)}
        />
        <TaskDatePicker 
          label="End Date" 
          dateStr={task.end_date} 
          onUpdate={(detail) => updateTask('end_date', detail.date)}
        />
      </div>
    </div>
    
    <Separator class="my-4" />
    
    <!-- We're passing description even though it's not in the main Task schema initially, 
         you might want to add it to backend if needed, or map it to a specific field -->
    <TaskDescription 
      description={task.description || ''} 
      onUpdate={(detail) => updateTask('description', detail.description)} 
    />
    
    <div class="h-4 border-t border-border/40 w-full mt-4 pt-4 flex items-center justify-center">
        <span class="text-xs text-muted-foreground">Activity coming soon...</span>
    </div>
  </div>
</div>

<style>
  /* Base styles for scrollable area */
  .overflow-y-auto {
    scrollbar-width: thin;
    scrollbar-color: hsl(var(--border)) transparent;
  }
  
  .overflow-y-auto::-webkit-scrollbar {
    width: 6px;
  }
  
  .overflow-y-auto::-webkit-scrollbar-track {
    background: transparent;
  }
  
  .overflow-y-auto::-webkit-scrollbar-thumb {
    background-color: hsl(var(--border));
    border-radius: 20px;
  }
</style>
