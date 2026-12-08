import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { useBackendConnection } from '../lib/useBackendConnection';
import { useMemo, useState } from 'react';
import { Button, Checkbox, Group, Paper, Radio, Stack, Tabs, Text, Textarea } from '@mantine/core';
import { IconSend } from '@tabler/icons-react';
import type { AgentQuestionAnswer, AgentQuestionItem, AgentQuestionPrompt, QuestionSubmission } from '../types';

interface AgentQuestionFormProps {
  prompt: AgentQuestionPrompt;
  isSubmitting?: boolean;
  onSubmit: (submission: QuestionSubmission) => void | Promise<void>;
}

export function AgentQuestionForm({ prompt, isSubmitting = false, onSubmit }: AgentQuestionFormProps) {
  useLocalization();
  const { writesBlocked } = useBackendConnection();
  const [activeQuestion, setActiveQuestion] = useState(0);
  const [selected, setSelected] = useState<Record<number, string[]>>({});
  const [custom, setCustom] = useState<Record<number, string>>({});

  const answers = useMemo<AgentQuestionAnswer[]>(() => prompt.questions.map((question) => ({
    questionIndex: question.index,
    selectedLabels: selected[question.index] ?? [],
    customText: custom[question.index]?.trim() || null,
  })), [custom, prompt.questions, selected]);

  const valid = prompt.questions.every((question) => {
    const labels = selected[question.index] ?? [];
    const text = custom[question.index]?.trim() ?? '';
    if (question.type === 'open') return Boolean(text);
    if (question.type === 'single') return labels.length === 1 || (question.allowCustom && Boolean(text));
    return labels.length > 0 || (question.allowCustom && Boolean(text));
  });

  const setSingle = (question: AgentQuestionItem, label: string, position: number) => {
    setSelected((current) => ({ ...current, [question.index]: [label] }));
    if (position < prompt.questions.length - 1) setActiveQuestion(position + 1);
  };
  const toggleMultiple = (question: AgentQuestionItem, label: string) => setSelected((current) => {
    const values = current[question.index] ?? [];
    return { ...current, [question.index]: values.includes(label) ? values.filter((value) => value !== label) : [...values, label] };
  });

  const questionSection = (question: AgentQuestionItem, position: number) => <Stack gap="xs" className="agent-question-section">
    {question.header && <Text className="agent-question-section__header">{question.header}</Text>}
    <Text fw={700}>{question.question}</Text>
    {question.type === 'single' && <Stack gap={7} role="radiogroup" aria-label={question.question}>
      {question.options.map((option) => {
        const checked = (selected[question.index] ?? []).includes(option.label);
        return <Paper component="label" key={option.label} className={`agent-question-option${checked ? ' agent-question-option--selected' : ''}`}>
          <Radio checked={checked} onChange={() => setSingle(question, option.label, position)} aria-label={option.label} />
          <span><Text fw={700}>{option.label}</Text>{option.description && <Text size="sm" c="dimmed">{option.description}</Text>}</span>
        </Paper>;
      })}
    </Stack>}
    {question.type === 'multiple' && <Stack gap={7} role="group" aria-label={question.question}>
      {question.options.map((option) => {
        const checked = (selected[question.index] ?? []).includes(option.label);
        return <Paper component="label" key={option.label} className={`agent-question-option${checked ? ' agent-question-option--selected' : ''}`}>
          <Checkbox checked={checked} onChange={() => toggleMultiple(question, option.label)} aria-label={option.label} />
          <span><Text fw={700}>{option.label}</Text>{option.description && <Text size="sm" c="dimmed">{option.description}</Text>}</span>
        </Paper>;
      })}
    </Stack>}
    {(question.type === 'open' || question.allowCustom) && <Textarea
      aria-label={question.type === 'open' ? question.question : t("Custom answer for {arg0}", { arg0: question.header || question.question })}
      placeholder={question.type === 'open' ? t("Type your response…") : t("Or write a custom answer…")}
      minRows={question.type === 'open' ? 3 : 2}
      maxRows={question.type === 'open' ? 5 : 3}
      autosize
      value={custom[question.index] ?? ''}
      onChange={(event) => { const value = event.currentTarget.value; setCustom((current) => ({ ...current, [question.index]: value })); }}
    />}
  </Stack>;

  return <Stack gap="md" className="agent-question-form">
    {prompt.questions.length > 1 ? <Tabs
      value={String(Math.min(activeQuestion, prompt.questions.length - 1))}
      onChange={(value) => { if (value !== null) setActiveQuestion(Number(value)); }}
      keepMounted={false}
      className="agent-question-tabs"
    >
      <Tabs.List grow aria-label={t("Questions")} className="agent-question-tabs__list">
        {prompt.questions.map((question, position) => <Tabs.Tab key={question.index} value={String(position)} className="agent-question-tabs__tab">
          {position + 1}/{prompt.questions.length}
        </Tabs.Tab>)}
      </Tabs.List>
      {prompt.questions.map((question, position) => <Tabs.Panel key={question.index} value={String(position)} pt="sm">
        <Paper className="agent-question-card" p="md">{questionSection(question, position)}</Paper>
      </Tabs.Panel>)}
    </Tabs> : prompt.questions[0] ? questionSection(prompt.questions[0], 0) : null}
    <Group justify="flex-end">
      <Button
        size="xs"
        variant="light"
        color="orange"
        leftSection={<IconSend size={14} />}
        loading={isSubmitting}
        disabled={writesBlocked || !valid || isSubmitting}
        onClick={() => void onSubmit({ questionId: prompt.questionId, runId: prompt.runId, answers })}
      >{t("Submit Answer")}</Button>
    </Group>
  </Stack>;
}
