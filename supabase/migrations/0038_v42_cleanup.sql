-- Breen Cafe V4.2.4 · removes finance.receive_po_to_stock (0034/0035).
-- It added to the cafe-wide menu-item stock and nothing in the app ever called it. Purchase orders are linked to
-- ingredients in `inventory`, and public.receive_goods (see 0036) already adds delivered quantities there inside the
-- goods-receipt transaction. Keeping a second, unused stock-in path invites someone to wire up the wrong one.
drop function if exists finance.receive_po_to_stock(bigint, jsonb, text);
