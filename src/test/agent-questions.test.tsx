import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { AgentQuestionForm } from '../components/AgentQuestionForm';
import { agentQuestionMessagePresentation, isAlreadyResolvedError, parseAnswerDisplay, parseQuestionPrompt, pendingQuestionFromNotification, questionAskerFromMessage, questionAskerFromPending, questionPromptFromMessage } from '../lib/agentQuestions';
import { theme } from '../theme';
import type { AgentQuestionPrompt } from '../types';

afterEach(cleanup);

describe('agent question contract', () => {
  it('parses PascalCase metadata and string or numeric message kinds', () => {
    const metadata = JSON.stringify({
      QuestionId: 'question-1',
      RunId: 'run-1',
      Questions: [{ Header: 'Meal', Question: 'What should we cook?', Type: 'multiple', AllowCustom: true, Options: [{ Label: 'Pasta', Description: 'Quick' }] }],
    });
    const prompt = questionPromptFromMessage({ Kind: 4, MetadataJson: metadata });
    expect(prompt).toEqual({
      questionId: 'question-1',
      runId: 'run-1',
      questions: [{ index: 0, header: 'Meal', question: 'What should we cook?', type: 'multiple', allowCustom: true, options: [{ label: 'Pasta', description: 'Quick' }] }],
    });
    expect(questionPromptFromMessage({ kind: 'AgentQuestion', content: metadata })).toEqual(prompt);
    expect(parseQuestionPrompt('not json')).toBeUndefined();
  });

  it('extracts a validated question appended to assistant Markdown', () => {
    const payload = JSON.stringify({
      questionId: 'question-mixed',
      runId: 'run-mixed',
      questions: [{
        header: 'Mobile role',
        question: 'What should users be able to do on mobile?',
        type: 'multiple',
        options: [{ label: 'Chat', description: 'Ask agents and review results with {nested} details' }],
        allowCustom: true,
      }],
    });
    const presentation = agentQuestionMessagePresentation({
      role: 'assistant',
      content: `This is an **introductory explanation**.\n\n${payload}`,
    });

    expect(presentation.prompt).toMatchObject({ questionId: 'question-mixed', runId: 'run-mixed' });
    expect(presentation.content).toBe('This is an **introductory explanation**.');
  });

  it('resolves asker names in both casing styles without using the owner as a fallback', () => {
    expect(questionAskerFromPending({
      QuestionId: 'question-1',
      RunId: 'run-1',
      AgentId: 'researcher',
      OwnerAgentId: 'owner',
      AskingAgentDisplayName: 'Researcher',
    })).toMatchObject({ askingAgentId: 'researcher', displayName: 'Researcher', ownerAgentId: 'owner' });

    expect(questionAskerFromMessage({
      kind: 'AgentQuestion',
      content: JSON.stringify({
        askingAgentId: 'writer',
        askingAgentDisplayName: 'Writer',
        ownerAgentId: 'owner',
      }),
    })).toMatchObject({ askingAgentId: 'writer', displayName: 'Writer', ownerAgentId: 'owner' });

    expect(questionAskerFromMessage({ kind: 'AgentQuestion', ownerAgentId: 'owner' })).toMatchObject({
      askingAgentId: undefined,
      displayName: 'Agent',
      ownerAgentId: 'owner',
    });
  });

  it('removes a fenced question payload but leaves ordinary JSON untouched', () => {
    const payload = JSON.stringify({
      questionId: 'question-fenced',
      runId: 'run-fenced',
      questions: [{ question: 'Choose one', type: 'single', options: [{ label: 'One' }] }],
    });
    expect(agentQuestionMessagePresentation({
      role: 'assistant',
      content: `Before the question.\n\n\`\`\`json\n${payload}\n\`\`\``,
    })).toMatchObject({ content: 'Before the question.', prompt: { questionId: 'question-fenced' } });

    const ordinary = 'API result:\n```json\n{"status":"ok","items":[]}\n```';
    expect(agentQuestionMessagePresentation({ role: 'assistant', content: ordinary })).toEqual({ content: ordinary });
    expect(agentQuestionMessagePresentation({ role: 'assistant', content: '{"questionId":"broken"' })).toEqual({ content: '{"questionId":"broken"' });
  });

  it('formats persisted structured answers and notification fallbacks', () => {
    expect(parseAnswerDisplay(JSON.stringify({ Status: 'Answered', QuestionId: 'question-1', Answers: [
      { Header: 'Meal', SelectedLabels: ['Pasta', 'Soup'], CustomText: 'Salad' },
    ] }))).toEqual({
      questionId: 'question-1',
      displayText: 'Meal: Pasta, Soup, Salad',
      answers: [{ header: 'Meal', selectedLabels: ['Pasta', 'Soup'], customText: 'Salad' }],
    });
    expect(pendingQuestionFromNotification({
      source: 'user_question',
      agentId: 'owner',
      runId: 'run-1',
      metadataJson: JSON.stringify({ questionId: 'question-1', runId: 'run-1', questions: [{ header: 'Meal', question: 'Choose', type: 'single', options: [{ label: 'Pasta' }] }] }),
    })).toMatchObject({ questionId: 'question-1', runId: 'run-1', agentId: 'owner' });
  });

  it('does not hide a pending question for a conflict response', () => {
    expect(isAlreadyResolvedError({ status: 404 })).toBe(true);
    expect(isAlreadyResolvedError({ status: 410 })).toBe(true);
    expect(isAlreadyResolvedError({ status: 409, message: 'channel_mismatch' })).toBe(false);
  });
});

describe('AgentQuestionForm', () => {
  it('validates and submits single, multiple, and open answers together', () => {
    const prompt: AgentQuestionPrompt = {
      questionId: 'question-1',
      runId: 'run-1',
      questions: [
        { index: 0, header: 'Speed', question: 'How fast?', type: 'single', allowCustom: false, options: [{ label: 'Quick', description: 'Under 20 minutes' }] },
        { index: 1, header: 'Food', question: 'What kinds?', type: 'multiple', allowCustom: true, options: [{ label: 'Pasta' }, { label: 'Soup' }] },
        { index: 2, header: 'Notes', question: 'Anything else?', type: 'open', allowCustom: false, options: [] },
      ],
    };
    const onSubmit = vi.fn();
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><AgentQuestionForm prompt={prompt} onSubmit={onSubmit} /></MantineProvider>);
    const submit = screen.getByRole('button', { name: 'Submit Answer' });
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['1/3', '2/3', '3/3']);
    expect(screen.getByText('How fast?')).toBeInTheDocument();
    expect(screen.queryByText('What kinds?')).not.toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Quick'));
    expect(screen.getByRole('tab', { name: '2/3' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('How fast?')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Pasta'));
    expect(screen.getByRole('tab', { name: '2/3' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: '3/3' }));
    fireEvent.change(screen.getByLabelText('Anything else?'), { target: { value: 'No allergies' } });
    expect(submit).toBeEnabled();
    fireEvent.click(screen.getByRole('tab', { name: '1/3' }));
    expect(screen.getByLabelText('Quick')).toBeChecked();
    fireEvent.click(screen.getByRole('tab', { name: '3/3' }));
    expect(screen.getByLabelText('Anything else?')).toHaveValue('No allergies');
    fireEvent.click(submit);
    expect(onSubmit).toHaveBeenCalledWith({
      questionId: 'question-1',
      runId: 'run-1',
      answers: [
        { questionIndex: 0, selectedLabels: ['Quick'], customText: null },
        { questionIndex: 1, selectedLabels: ['Pasta'], customText: null },
        { questionIndex: 2, selectedLabels: [], customText: 'No allergies' },
      ],
    });
  });

  it('keeps a single question compact without tabs', () => {
    const prompt: AgentQuestionPrompt = {
      questionId: 'question-1',
      runId: 'run-1',
      questions: [{ index: 0, header: 'Notes', question: 'Anything else?', type: 'open', allowCustom: false, options: [] }],
    };
    const onSubmit = vi.fn();
    render(<MantineProvider theme={theme} defaultColorScheme="dark"><AgentQuestionForm prompt={prompt} onSubmit={onSubmit} /></MantineProvider>);

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByText('Anything else?')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Anything else?'), { target: { value: 'Nothing more' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));
    expect(onSubmit).toHaveBeenCalledWith({
      questionId: 'question-1',
      runId: 'run-1',
      answers: [{ questionIndex: 0, selectedLabels: [], customText: 'Nothing more' }],
    });
  });
});
