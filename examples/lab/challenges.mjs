const contests = [
  [
    'dispatch',
    'First driver wins',
    'Rider',
    'Driver',
    'Claim pickup',
    'Airport pickup',
    'Two drivers see one pickup. Switch to a driver to claim it, then refresh as the rider.',
  ],
  [
    'seats',
    'Last seat',
    'Box office',
    'Fan',
    'Buy seat',
    'Balcony A12',
    'Both fans want the same seat. The box office can verify the single reservation.',
  ],
  [
    'stays',
    'Cabin reservations',
    'Host',
    'Guest',
    'Reserve nights',
    'Saturday',
    'Guest A requests Friday and Saturday. Guest B requests Sunday and Saturday. A collision releases both nights of the losing request.',
  ],
  [
    'billing',
    'Payment retries',
    'Auditor',
    'Merchant',
    'Record event',
    'Invoice 17 paid',
    'Deliver the same event twice. The ledger accepts one entry for this invoice. No money moves.',
  ],
  [
    'checkout',
    'Store checkout',
    'Warehouse',
    'Buyer',
    'Place order',
    'Order 42',
    'Try an order with a duplicate line, then submit the corrected order. Both the header and lines must commit together.',
  ],
].map(([table, title, observer, actor, action, key, story]) => ({
  table,
  title,
  story,
  actors: [observer, actor + ' A', 'Observer', actor + ' B'],
  action,
  kind: 'race',
  key,
}));
const shared = [
  [
    'channel',
    'Team channel',
    'Moderator',
    'Member',
    'Post update',
    'Standup',
    'Send a live update, then remove member access. Refresh as a member to check visibility.',
  ],
  [
    'board',
    'Shared board',
    'Lead',
    'Contributor',
    'Move up',
    'Design',
    'Move a card up. Both changes save in one transaction. Refresh in the other tab to see the new order.',
  ],
  [
    'photos',
    'Private feed',
    'Photographer',
    'Follower',
    'Publish',
    'Sunrise',
    'Followers see published photos. The photographer can return the post to private.',
  ],
  [
    'drafts',
    'Shared document',
    'Author',
    'Editor',
    'Save edit',
    'Project brief',
    'Two editors can open revision one. Only the first save can advance it to revision two.',
  ],
].map(([table, title, owner, member, action, key, story]) => ({
  table,
  title,
  story,
  actors: [owner, member + ' A', 'Outsider', member + ' B'],
  action,
  kind: 'shared',
  key,
}));
export const challenges = [...contests, ...shared];

export function challengeRecipe(item, users) {
  const { table, key } = item;
  const schema = {
    name: table,
    columns: [
      { name: 'slot', type: 'text', unique: true, nullable: false },
      {
        name: 'actor_id',
        type: 'uuid',
        nullable: false,
        references: { table: 'system_users' },
      },
    ],
  };
  const read = { table, action: 'read', columns: '*' };
  if (item.kind === 'race') {
    const slots =
      table === 'stays'
        ? [key, 'Friday', 'Sunday']
        : table === 'checkout'
          ? [key, 'Tea', 'Coffee']
          : [key];
    const create = {
      table,
      action: 'create',
      columns: ['slot', 'actor_id'],
      checkFilter: { actor_id: { _equals: '$USER_ID' }, slot: { _in: slots } },
    };
    return {
      schema,
      customers: [
        {
          ...read,
          rowFilter: { actor_id: { _in: [users.worker.id, users.substitute.id] } },
        },
      ],
      staff: [{ ...read, rowFilter: { actor_id: { _equals: '$USER_ID' } } }, create],
    };
  }
  schema.columns.push(
    { name: 'body', type: 'text', nullable: false },
    { name: 'visible', type: 'boolean', nullable: false },
    { name: 'position', type: 'integer', nullable: false },
  );
  const own = { actor_id: { _equals: '$USER_ID' } };
  const visible = { visible: { _equals: true } };
  const update = (columns, rowFilter, checkFilter = rowFilter) => ({
    table,
    action: 'update',
    columns,
    rowFilter,
    checkFilter,
  });
  const customers = [{ ...read, rowFilter: own }];
  const staff = [{ ...read, rowFilter: visible }];
  if (table === 'channel' || table === 'photos')
    customers.push(update(['visible', 'body'], own));
  if (table === 'channel') staff.push(update(['body'], visible));
  if (table === 'board') staff.push(update(['position'], visible));
  if (table === 'drafts')
    staff.push(
      update(
        ['body', 'position'],
        { ...visible, position: { _equals: 1 } },
        { ...visible, position: { _equals: 2 } },
      ),
    );
  return { schema, customers, staff };
}
