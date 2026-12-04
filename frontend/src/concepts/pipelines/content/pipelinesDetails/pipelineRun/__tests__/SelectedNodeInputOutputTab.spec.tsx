/* eslint-disable camelcase */
import React from 'react';

import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import { BrowserRouter } from 'react-router-dom';
import SelectedNodeInputOutputTab from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/SelectedNodeInputOutputTab';
import {
  IOTypeKF,
  PipelineArtifactTypeKF,
  PipelineTaskKF,
  TaskStateKF,
} from '#~/concepts/pipelines/kfTypes';

jest.mock('#~/components/MaxHeightCodeEditor', () => ({
  MaxHeightCodeEditor: ({ code }: { code: string }) => JSON.stringify(JSON.parse(code)),
}));

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: () => ({ namespace: 'test-ns' }),
}));

const runtimeTask = (parameters: PipelineTaskKF['inputs']): PipelineTaskKF => ({
  task_id: 'task-1',
  run_id: 'run-1',
  name: 'train',
  state: TaskStateKF.SUCCEEDED,
  inputs: parameters,
});

describe('SelectedNodeInputOutputTab', () => {
  it('should render parameter values from the task', () => {
    render(
      <BrowserRouter>
        <SelectedNodeInputOutputTab
          task={{ type: 'task', name: 'train' }}
          runtimeTask={runtimeTask({
            parameters: [
              {
                parameter_key: 'param-string-1',
                type: IOTypeKF.RUNTIME_VALUE_INPUT,
                value: 'Some string',
              },
              { parameter_key: 'param-string-2', type: IOTypeKF.RUNTIME_VALUE_INPUT, value: '' },
              {
                parameter_key: 'param-string-3',
                type: IOTypeKF.RUNTIME_VALUE_INPUT,
                value: '10.10',
              },
              {
                parameter_key: 'param-string-4',
                type: IOTypeKF.RUNTIME_VALUE_INPUT,
                value: '{"some":"stringObject"}',
              },
              { parameter_key: 'param-int', type: IOTypeKF.RUNTIME_VALUE_INPUT, value: 1 },
              { parameter_key: 'param-double', type: IOTypeKF.RUNTIME_VALUE_INPUT, value: 12.15 },
              { parameter_key: 'param-bool', type: IOTypeKF.RUNTIME_VALUE_INPUT, value: true },
              {
                parameter_key: 'param-struct',
                type: IOTypeKF.RUNTIME_VALUE_INPUT,
                value: { some: 'object' },
              },
              {
                parameter_key: 'param-list',
                type: IOTypeKF.RUNTIME_VALUE_INPUT,
                value: [{ list: 'item-1' }, { list: 'item-2' }],
              },
            ],
          })}
        />
      </BrowserRouter>,
    );

    expect(screen.getByTestId('execution-name')).toHaveTextContent('train');
    expect(screen.getByText('Some string')).toBeVisible();
    expect(screen.getByText('No value')).toBeVisible();
    expect(screen.getByText('{"some":"stringObject"}')).toBeVisible();
    expect(screen.getByText('1')).toBeVisible();
    expect(screen.getByText('12.15')).toBeVisible();
    expect(screen.getByText('True')).toBeVisible();
    expect(screen.getByText('{"some":"object"}')).toBeVisible();
    expect(screen.getByText('[{"list":"item-1"},{"list":"item-2"}]')).toBeVisible();
  });

  it('should link an output artifact to the artifact details page', () => {
    render(
      <BrowserRouter>
        <SelectedNodeInputOutputTab
          task={{
            type: 'task',
            name: 'train',
            outputs: { artifacts: [{ label: 'dataset', type: 'system.Dataset' }] },
          }}
          runtimeTask={{
            task_id: 'task-1',
            run_id: 'run-1',
            name: 'train',
            state: TaskStateKF.SUCCEEDED,
            outputs: {
              artifacts: [
                {
                  artifact_key: 'dataset',
                  type: IOTypeKF.OUTPUT,
                  artifacts: [
                    {
                      artifact_id: 'artifact-uuid',
                      name: 'dataset',
                      type: PipelineArtifactTypeKF.DATASET,
                      uri: 's3://bucket/dataset',
                    },
                  ],
                },
              ],
            },
          }}
        />
      </BrowserRouter>,
    );

    expect(screen.getByRole('link', { name: 's3://bucket/dataset' })).toHaveAttribute(
      'href',
      '/develop-train/pipelines/artifacts/test-ns/artifact-uuid',
    );
  });

  it('should list every artifact in an output group', () => {
    render(
      <BrowserRouter>
        <SelectedNodeInputOutputTab
          task={{
            type: 'task',
            name: 'train',
            outputs: { artifacts: [{ label: 'metrics', type: 'system.Metrics' }] },
          }}
          runtimeTask={{
            task_id: 'task-1',
            run_id: 'run-1',
            name: 'train',
            state: TaskStateKF.SUCCEEDED,
            outputs: {
              artifacts: [
                {
                  artifact_key: 'metrics',
                  type: IOTypeKF.OUTPUT,
                  artifacts: [
                    {
                      artifact_id: 'accuracy-id',
                      name: 'accuracy',
                      type: PipelineArtifactTypeKF.METRIC,
                      uri: 's3://bucket/accuracy',
                    },
                    {
                      artifact_id: 'loss-id',
                      name: 'loss',
                      type: PipelineArtifactTypeKF.METRIC,
                      uri: 's3://bucket/loss',
                    },
                  ],
                },
              ],
            },
          }}
        />
      </BrowserRouter>,
    );

    expect(screen.getByRole('link', { name: 's3://bucket/accuracy' })).toBeVisible();
    expect(screen.getByRole('link', { name: 's3://bucket/loss' })).toBeVisible();
  });

  it('should keep an embedded artifact and still link a sibling group that is empty', () => {
    const taskRecord = {
      task_id: 'task-1',
      run_id: 'run-1',
      name: 'train',
      state: TaskStateKF.SUCCEEDED,
      inputs: {
        artifacts: [
          {
            artifact_key: 'model',
            type: IOTypeKF.TASK_OUTPUT_INPUT,
            artifacts: [
              {
                artifact_id: 'model-uuid',
                name: 'model',
                type: PipelineArtifactTypeKF.MODEL,
                uri: 's3://bucket/model',
              },
            ],
          },
          {
            artifact_key: 'dataset',
            type: IOTypeKF.TASK_OUTPUT_INPUT,
            artifacts: [],
          },
        ],
      },
      outputs: {
        artifacts: [
          {
            artifact_key: 'metrics',
            type: IOTypeKF.OUTPUT,
            artifacts: [
              {
                artifact_id: 'metrics-uuid',
                name: 'metrics',
                type: PipelineArtifactTypeKF.METRIC,
                uri: 's3://bucket/metrics',
              },
            ],
          },
          {
            artifact_key: 'html',
            type: IOTypeKF.OUTPUT,
            artifacts: [],
          },
        ],
      },
    };

    render(
      <BrowserRouter>
        <SelectedNodeInputOutputTab
          task={{
            type: 'task',
            name: 'train',
            inputs: {
              artifacts: [
                { label: 'model', type: 'system.Model' },
                { label: 'dataset', type: 'system.Dataset' },
              ],
            },
            outputs: {
              artifacts: [
                { label: 'metrics', type: 'system.Metrics' },
                { label: 'html', type: 'system.HTML' },
              ],
            },
          }}
          runtimeTask={taskRecord}
          artifactTasks={[
            {
              artifact_id: 'dataset-uuid',
              run_id: 'run-1',
              task_id: 'task-1',
              type: IOTypeKF.TASK_OUTPUT_INPUT,
              key: 'dataset',
            },
            {
              artifact_id: 'html-uuid',
              run_id: 'run-1',
              task_id: 'task-1',
              type: IOTypeKF.OUTPUT,
              key: 'html',
            },
          ]}
        />
      </BrowserRouter>,
    );

    expect(screen.getByRole('link', { name: 's3://bucket/model' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'dataset' })).toHaveAttribute(
      'href',
      '/develop-train/pipelines/artifacts/test-ns/dataset-uuid',
    );
    expect(screen.getByRole('link', { name: 's3://bucket/metrics' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'html' })).toHaveAttribute(
      'href',
      '/develop-train/pipelines/artifacts/test-ns/html-uuid',
    );
  });

  it('should show a loading indicator until artifact links arrive', () => {
    render(
      <BrowserRouter>
        <SelectedNodeInputOutputTab
          task={{
            type: 'task',
            name: 'train',
            outputs: { artifacts: [{ label: 'dataset', type: 'system.Dataset' }] },
          }}
          runtimeTask={{
            task_id: 'task-1',
            run_id: 'run-1',
            name: 'train',
            state: TaskStateKF.SUCCEEDED,
            outputs: {
              artifacts: [{ artifact_key: 'dataset', type: IOTypeKF.OUTPUT, artifacts: [] }],
            },
          }}
          artifactTasks={[]}
          artifactTasksLoaded={false}
        />
      </BrowserRouter>,
    );

    expect(screen.getByLabelText('Loading output artifacts')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'dataset' })).not.toBeInTheDocument();
    expect(screen.queryByText('system.Dataset')).not.toBeInTheDocument();
  });

  it('should show a declared artifact name and type when nothing has been produced', () => {
    render(
      <BrowserRouter>
        <SelectedNodeInputOutputTab
          task={{
            type: 'task',
            name: 'train',
            inputs: { artifacts: [{ label: 'model', type: 'system.Model' }] },
            outputs: {
              artifacts: [
                { label: 'dataset', type: 'system.Dataset' },
                { label: 'executor-logs', type: 'system.Artifact' },
              ],
            },
          }}
          runtimeTask={{
            task_id: 'task-1',
            run_id: 'run-1',
            name: 'train',
            state: TaskStateKF.RUNNING,
          }}
          artifactTasks={[]}
          artifactTasksLoaded
        />
      </BrowserRouter>,
    );

    expect(screen.getByText('Input artifacts')).toBeVisible();
    expect(screen.getByText('model')).toBeVisible();
    expect(screen.getByText('system.Model')).toBeVisible();
    expect(screen.getByText('Output artifacts')).toBeVisible();
    expect(screen.getByText('dataset')).toBeVisible();
    expect(screen.getByText('system.Dataset')).toBeVisible();
    expect(screen.queryByText('executor-logs')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('should use artifact links when an output group has no embedded artifacts', () => {
    render(
      <BrowserRouter>
        <SelectedNodeInputOutputTab
          task={{
            type: 'task',
            name: 'train',
            outputs: { artifacts: [{ label: 'dataset', type: 'system.Dataset' }] },
          }}
          runtimeTask={{
            task_id: 'task-1',
            run_id: 'run-1',
            name: 'train',
            state: TaskStateKF.SUCCEEDED,
            outputs: {
              artifacts: [
                {
                  artifact_key: 'dataset',
                  type: IOTypeKF.OUTPUT,
                  artifacts: [],
                },
              ],
            },
          }}
          artifactTasks={[
            {
              artifact_id: 'artifact-uuid',
              run_id: 'run-1',
              task_id: 'task-1',
              type: IOTypeKF.OUTPUT,
              key: 'dataset',
            },
          ]}
        />
      </BrowserRouter>,
    );

    expect(screen.getByRole('link', { name: 'dataset' })).toHaveAttribute(
      'href',
      '/develop-train/pipelines/artifacts/test-ns/artifact-uuid',
    );
  });

  it('should omit executor logs that the component does not declare', () => {
    render(
      <BrowserRouter>
        <SelectedNodeInputOutputTab
          task={{
            type: 'task',
            name: 'train',
            outputs: { artifacts: [{ label: 'dataset', type: 'system.Dataset' }] },
          }}
          runtimeTask={{
            task_id: 'task-1',
            run_id: 'run-1',
            name: 'train',
            state: TaskStateKF.SUCCEEDED,
            outputs: {
              artifacts: [
                {
                  artifact_key: 'dataset',
                  type: IOTypeKF.OUTPUT,
                  artifacts: [
                    {
                      artifact_id: 'artifact-uuid',
                      name: 'dataset',
                      type: PipelineArtifactTypeKF.DATASET,
                      uri: 's3://bucket/dataset',
                    },
                  ],
                },
                {
                  artifact_key: 'executor-logs',
                  type: IOTypeKF.OUTPUT,
                  artifacts: [
                    {
                      artifact_id: 'logs-uuid',
                      name: 'executor-logs',
                      type: PipelineArtifactTypeKF.ARTIFACT,
                      uri: 's3://bucket/executor-logs',
                    },
                  ],
                },
              ],
            },
          }}
        />
      </BrowserRouter>,
    );

    expect(screen.getByText('dataset')).toBeVisible();
    expect(screen.queryByText('executor-logs')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 's3://bucket/executor-logs' }),
    ).not.toBeInTheDocument();
  });
});
