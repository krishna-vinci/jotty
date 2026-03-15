<script lang="ts">
  import { createEventDispatcher } from 'svelte';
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
  export let task: any = {};
  export let allLabels: any[] = [];
  export let allUsers: any[] = [];

  const dispatch = createEventDispatcher();

  function updateTask(field: string, value: any) {
    const updatedTask = { ...task, [field]: value };
    dispatch('update', updatedTask);
  }

  function handleLabelAdd(e: CustomEvent) {
    dispatch('addLabel', e.detail);
  }

  function handleLabelRemove(e: CustomEvent) {
    dispatch('removeLabel', e.detail);
  }

  function handleAssigneeAdd(e: CustomEvent) {
    dispatch('addAssignee', e.detail);
  }

  function handleAssigneeRemove(e: CustomEvent) {
    dispatch('removeAssignee', e.detail);
  }

  function handleReminderAdd(e: CustomEvent) {
    dispatch('addReminder', e.detail);
  }

  function handleReminderRemove(e: CustomEvent) {
    dispatch('removeReminder', e.detail);
  }

  function toggleStatus() {
    const newStatus = task.status === 'completed' ? 'pending' : 'completed';
    updateTask('status', newStatus);
  }
</script>

<div class="flex flex-col h-full w-full bg-transparent text-card-foreground">
  <!-- Header Actions -->
  <div class="flex items-start justify-between px-5 pt-5 pb-3">
    <div class="flex-1 mr-4">
      <div class="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-1">
        Inbox
      </div>
      <div class="space-y-1">
        <TaskTitle 
          title={task.content || 'Untitled Task'} 
          on:update={(e) => updateTask('content', e.detail.title)} 
        />
      </div>
    </div>
    <div class="flex items-center gap-1.5 flex-shrink-0">
      <Button 
        variant={task.status === 'completed' ? 'default' : 'default'} 
        size="sm"
        onclick={toggleStatus}
        class={task.status === 'completed' ? 'bg-green-600 hover:bg-green-700 text-white rounded-md' : 'bg-blue-600 hover:bg-blue-700 text-white rounded-md'}
      >
        <CheckSquare class="h-3.5 w-3.5 mr-1.5" />
        {task.status === 'completed' ? 'Completed' : 'Mark complete'}
      </Button>
      <Button variant="outline" size="icon" class="h-8 w-8 rounded-md border-border/50 text-muted-foreground hover:text-foreground" onclick={() => dispatch('delete')}>
        <Trash2 class="h-3.5 w-3.5" />
      </Button>
      <Button variant="outline" size="icon" class="h-8 w-8 rounded-md border-border/50 text-muted-foreground hover:text-foreground" onclick={() => dispatch('close')}>
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="1" y1="1" x2="13" y2="13"/><line x1="13" y1="1" x2="1" y2="13"/></svg>
      </Button>
    </div>
  </div>

  <!-- Scrollable Content -->
  <!-- Tabs -->
  <div class="flex gap-4 border-b border-border/40 px-5 pt-2">
    <button class="text-sm font-medium text-foreground border-b-2 border-foreground pb-2 -mb-[1px]">Details</button>
    <button class="text-sm font-medium text-muted-foreground pb-2 hover:text-foreground transition-colors -mb-[1px]">Description</button>
    <button class="text-sm font-medium text-muted-foreground pb-2 hover:text-foreground transition-colors -mb-[1px]">Activity</button>
  </div>

  <!-- Scrollable Content -->
  <div class="flex-1 overflow-y-auto p-5 pt-4 space-y-6">
    
    <div class="grid gap-4">
      <TaskLabelManager 
        taskLabels={task.labels || []} 
        {allLabels}
        on:add={handleLabelAdd}
        on:remove={handleLabelRemove}
      />
      
      <TaskAssigneeManager 
        taskAssignees={task.assignees || []} 
        {allUsers}
        on:add={handleAssigneeAdd}
        on:remove={handleAssigneeRemove}
      />
      
      <TaskReminderManager 
        reminders={task.reminders || []}
        on:add={handleReminderAdd}
        on:remove={handleReminderRemove}
      />
      
      <Separator class="my-2" />
      
      <div class="space-y-3">
        <TaskDatePicker 
          label="Due Date" 
          dateStr={task.due_date} 
          on:update={(e) => updateTask('due_date', e.detail.date)}
        />
        <TaskDatePicker 
          label="Start Date" 
          dateStr={task.start_date} 
          on:update={(e) => updateTask('start_date', e.detail.date)}
        />
        <TaskDatePicker 
          label="End Date" 
          dateStr={task.end_date} 
          on:update={(e) => updateTask('end_date', e.detail.date)}
        />
      </div>
    </div>
    
    <Separator class="my-4" />
    
    <!-- We're passing description even though it's not in the main Task schema initially, 
         you might want to add it to backend if needed, or map it to a specific field -->
    <TaskDescription 
      description={task.description || ''} 
      on:update={(e) => updateTask('description', e.detail.description)} 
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
