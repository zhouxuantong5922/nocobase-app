import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRightIcon, LayersIcon, ShieldCheckIcon } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';

export interface ModuleSkeletonProps {
  readonly eyebrow: string;
  readonly title: string;
  readonly description: string;
  readonly tablePrefix: string;
  readonly securityLevel: string;
  readonly plannedItems: readonly {
    readonly name: string;
    readonly detail: string;
  }[];
  readonly primaryAction?: {
    readonly label: string;
    readonly to: string;
  };
  readonly extra?: ReactNode;
}

export function ModuleSkeletonPage({
  eyebrow,
  title,
  description,
  tablePrefix,
  securityLevel,
  plannedItems,
  primaryAction,
  extra,
}: ModuleSkeletonProps): ReactElement {
  return (
    <PageContainer>
      <PageHeader
        eyebrow={eyebrow}
        title={title}
        description={description}
        actions={
          primaryAction ? (
            <Button
              render={<Link to={primaryAction.to} />}
              nativeButton={false}
            >
              {primaryAction.label}
              <ArrowRightIcon className='size-4' aria-hidden />
            </Button>
          ) : undefined
        }
      />

      <div className='flex flex-wrap gap-2'>
        <StatusBadge tone='info'>
          <LayersIcon className='mr-1 size-3.5' aria-hidden />
          {`表前缀约定: ${tablePrefix}`}
        </StatusBadge>
        <StatusBadge tone='warning'>
          <ShieldCheckIcon className='mr-1 size-3.5' aria-hidden />
          {`密级边界: ${securityLevel}`}
        </StatusBadge>
        <StatusBadge tone='neutral'>骨架已就绪 · 待下一阶段精修</StatusBadge>
      </div>

      {extra}

      <Card>
        <CardHeader>
          <CardTitle>规划能力与数据边界</CardTitle>
          <CardDescription>
            此模块菜单、路由与权限标识已按平台架构蓝图注册，可通过「Runner
            研发工单」继续由 Agent 按 Spec 增量交付。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className='grid gap-3 sm:grid-cols-2'>
            {plannedItems.map((item) => (
              <li
                key={item.name}
                className='rounded-lg border border-border bg-muted/30 p-3'
              >
                <p className='text-sm font-medium'>{item.name}</p>
                <p className='mt-1 text-xs leading-5 text-muted-foreground'>
                  {item.detail}
                </p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
