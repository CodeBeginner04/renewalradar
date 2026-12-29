
// The MCP server: the connection between Claude and RenewalRadar.
// Each tool is a small wrapper around service.ts.

import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { z } from 'zod';

import * as s from './schemas.js';
import * as svc from './service.js';

// Standard successful MCP response.
const ok = (data: Record<string, unknown>) => ({
  content: [
    {
      type: 'text' as const,
      text: JSON.stringify(data),
    },
  ],
  structuredContent: data,
});

// Standardized error handling.
async function run(
  work: () => Promise<Record<string, unknown>>
) {
  try {
    return ok(await work());
  } catch (e) {
    const message =
      e instanceof svc.AppError
        ? e.message
        : 'Internal error. The change was not saved.';

    if (!(e instanceof svc.AppError)) {
      console.error('MCP tool error:', e);
    }

    return {
      content: [
        {
          type: 'text' as const,
          text: message,
        },
      ],
      isError: true,
    };
  }
}

// Tool annotations.
const READ = {
  readOnlyHint: true,
  openWorldHint: false,
};

const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};

// Build a workspace-specific MCP server.
export function buildServer(ws: string) {
  if (!ws) {
    throw new Error('Workspace ID is required.');
  }

  const server = new McpServer(
    {
      name: 'renewalradar',
      version: '1.0.0',
    },
    {
      instructions:
        `RenewalRadar stores a company's vendor contracts and renewal deadlines. Today is ${svc.today()}. ` +
        'To add a contract: call create_vendor (safe if it exists), then create_contract with the returned id. ' +
        'Do not invent values the user did not give; ask for the renewal date or amount if missing. ' +
        '"cancel_by" is the last day to give notice (renewal date minus notice period) - always mention it. ' +
        'To change a contract, find its id with list_contracts first. Confirm with the user before archiving.',
    }
  );

  // 1. Create vendor.
  server.registerTool(
    'create_vendor',
    {
      title: 'Create vendor',
      description:
        'Add a vendor. If one with the same name exists, returns it instead of duplicating.',
      inputSchema: s.vendorInput,
      annotations: WRITE,
    },
    (input) =>
      run(async () => ({
        vendor: await svc.createVendor(ws, input),
      }))
  );

  // 2. Create contract.
  server.registerTool(
    'create_contract',
    {
      title: 'Create contract',
      description:
        'Save a new contract for an existing vendor. Returns the stored record including the computed cancel_by date.',
      inputSchema: s.contractCreate,
      annotations: WRITE,
    },
    (input) =>
      run(async () => ({
        contract: await svc.createContract(ws, input, 'claude'),
      }))
  );

  // 3. List contracts.
  server.registerTool(
    'list_contracts',
    {
      title: 'List contracts',
      description:
        'List or search contracts. Use this to find a contract id before reading or changing it.',
      inputSchema: s.listInput,
      annotations: READ,
    },
    (input) =>
      run(async () => {
        const contracts = await svc.listContracts(ws, input);

        return {
          count: contracts.length,
          contracts,
        };
      })
  );

  // 4. Get contract details.
  server.registerTool(
    'get_contract',
    {
      title: 'Get contract',
      description:
        'Full details and change history of one contract.',
      inputSchema: s.idInput,
      annotations: READ,
    },
    ({ contract_id }) =>
      run(async () => ({
        contract: await svc.getContract(ws, contract_id),
      }))
  );

  // 5. Update contract.
  server.registerTool(
    'update_contract',
    {
      title: 'Update contract',
      description:
        'Change fields of a contract. Send only the fields that change. For status use update_renewal_status.',
      inputSchema: s.contractPatch.extend({
        contract_id: z.string().uuid(),
      }),
      annotations: WRITE,
    },
    ({ contract_id, ...patch }) =>
      run(async () => ({
        contract: await svc.updateContract(
          ws,
          contract_id,
          patch,
          'claude'
        ),
      }))
  );

  // 6. Archive contract.
  server.registerTool(
    'archive_contract',
    {
      title: 'Archive contract',
      description:
        'Remove a contract from active lists. Nothing is deleted and it can be restored in the dashboard. Ask the user to confirm first.',
      inputSchema: s.idInput.extend({
        confirm: z
          .literal(true)
          .describe('Set true only after the user has confirmed'),
      }),
      annotations: {
        ...WRITE,
        destructiveHint: true,
      },
    },
    ({ contract_id }) =>
      run(async () => ({
        contract: await svc.setArchived(
          ws,
          contract_id,
          true,
          'claude'
        ),
      }))
  );

  // 7. Upcoming renewals.
  server.registerTool(
    'get_upcoming_renewals',
    {
      title: 'Upcoming renewals',
      description:
        'Contracts whose renewal date or cancel-by date falls within the next N days, plus overdue ones. Sorted by cancel-by date.',
      inputSchema: s.upcomingInput,
      annotations: READ,
    },
    ({ days }) =>
      run(async () => {
        const contracts = await svc.upcomingRenewals(ws, days);

        return {
          today: svc.today(),
          window_days: days,
          count: contracts.length,
          contracts,
        };
      })
  );

  // 8. Update renewal status.
  server.registerTool(
    'update_renewal_status',
    {
      title: 'Update renewal status',
      description:
        'Set the renewal status, or record a completed renewal with a new renewal date.',
      inputSchema: s.statusInput,
      annotations: WRITE,
    },
    (input) =>
      run(async () => ({
        contract: await svc.updateStatus(ws, input, 'claude'),
      }))
  );

  return server;
}

// Stateless Streamable HTTP MCP handler.
// A new workspace-specific server is constructed for each handler.
export const handleMcp = (ws: string) => {
  if (!ws) {
    throw new Error('Workspace ID is required.');
  }

  return toNodeHandler(
    createMcpHandler(
      () => buildServer(ws),
      {
        onerror: (error) => {
          console.error('RenewalRadar MCP error:', error.message);
        },
      }
    )
  );
};
