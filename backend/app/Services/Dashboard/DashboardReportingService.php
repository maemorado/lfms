<?php

namespace App\Services\Dashboard;

use Illuminate\Http\Client\Pool;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpException;

final class DashboardReportingService
{
    private const REPORTS = [
        'reservations' => ['table' => 'reservations', 'date' => 'created_at', 'status' => true, 'search' => 'purpose'],
        'facility-utilization' => ['table' => 'reservations', 'date' => 'start_at', 'status' => true, 'search' => 'purpose'],
        'inventory' => ['table' => 'inventory_items', 'date' => 'created_at', 'status' => true, 'search' => 'name'],
        'inventory-movements' => ['table' => 'inventory_movements', 'date' => 'created_at', 'status' => false, 'search' => 'remarks'],
        'borrowings' => ['table' => 'borrow_requests', 'date' => 'requested_at', 'status' => true, 'search' => 'remarks'],
        'returns' => ['table' => 'return_transactions', 'date' => 'returned_at', 'status' => false, 'search' => 'remarks'],
        'maintenance' => ['table' => 'maintenance_requests', 'date' => 'created_at', 'status' => true, 'search' => 'description'],
        'incidents' => ['table' => 'incident_reports', 'date' => 'created_at', 'status' => true, 'search' => 'description'],
    ];

    private function assertConfigured(string $token): void
    {
        $url = rtrim((string) config('supabase.url'), '/');
        $key = (string) config('supabase.publishable_key');
        if ($url === '' || $key === '' || $token === '') {
            throw new HttpException(503, 'Dashboard and reporting services are unavailable for this session.');
        }
    }

    private function client(string $token)
    {
        $this->assertConfigured($token);

        return Http::acceptJson()->withHeaders([
            'apikey' => (string) config('supabase.publishable_key'),
            'Authorization' => 'Bearer '.$token,
        ])->timeout((int) config('supabase.auth_user_timeout', 10))
            ->connectTimeout((int) config('supabase.connect_timeout', 3));
    }

    /** Issue one named request inside an Http::pool() batch. */
    private function poolRequest(Pool $pool, string $token, string $key, string $table, array $query, string $prefer)
    {
        $this->assertConfigured($token);

        return $pool->as($key)->acceptJson()->withHeaders([
            'apikey' => (string) config('supabase.publishable_key'),
            'Authorization' => 'Bearer '.$token,
            'Prefer' => $prefer,
        ])->timeout((int) config('supabase.auth_user_timeout', 10))
            ->connectTimeout((int) config('supabase.connect_timeout', 3))
            ->get(rtrim((string) config('supabase.url'), '/').'/rest/v1/'.$table, $query);
    }

    /**
     * Every dashboard query uses the caller's Supabase JWT. PostgREST therefore
     * applies the existing RLS policies; this service never uses a service key.
     *
     * @return array{rows: array, range: ?string}
     */
    private function get(string $token, string $table, array $query = [], string $prefer = 'count=exact'): array
    {
        $response = $this->client($token)->withHeaders(['Prefer' => $prefer])
            ->get(rtrim((string) config('supabase.url'), '/').'/rest/v1/'.$table, $query);

        return $this->parseResponse($response);
    }

    /** Normalize both direct and pooled responses, including failed connections. */
    private function parseResponse($response): array
    {
        if ($response instanceof \Throwable) {
            throw new HttpException(502, 'The dashboard data could not be retrieved.');
        }

        if (!$response->successful()) {
            $status = $response->status();
            throw new HttpException(
                in_array($status, [401, 403, 404, 422], true) ? $status : 502,
                $status === 403
                    ? 'Your account cannot access this dashboard data.'
                    : 'The dashboard data could not be retrieved.',
            );
        }

        $rows = $response->json();
        if (!is_array($rows) || !array_is_list($rows)) {
            throw new HttpException(502, 'The dashboard data service returned an invalid response.');
        }

        return ['rows' => $rows, 'range' => $response->header('Content-Range')];
    }

    /**
     * PostgREST exact counts use ranges such as 0-0/42 or a wildcard zero range. A missing,
     * wildcard, or malformed total is an upstream data-integrity failure,
     * never a legitimate zero.
     */
    private function totalFromContentRange(?string $range): int
    {
        if (is_string($range)
            && preg_match('/^(?:\d+-\d+|\*)\/(\d+)$/', trim($range), $matches) === 1
        ) {
            return (int) $matches[1];
        }

        throw new HttpException(502, 'The dashboard data service returned incomplete pagination metadata.');
    }

    private function page(string $token, string $table, array $query, int $page, int $perPage): array
    {
        $query['limit'] = (string) $perPage;
        $query['offset'] = (string) (($page - 1) * $perPage);
        $result = $this->get($token, $table, $query);
        $total = $this->totalFromContentRange($result['range']);

        return [
            'data' => $result['rows'],
            'pagination' => [
                'current_page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
        ];
    }

    public function dashboard(string $token, string $userId, bool $admin, bool $canViewInventory): array
    {
        $this->assertConfigured($token);
        $now = now()->toIso8601String();

        // The dashboard is intentionally limited to inventory analytics,
        // reservation calendar entries, and currently published announcements.
        // All requests continue to use the caller JWT so Supabase RLS remains active.
        $queries = [];
        if ($canViewInventory) {
            $activeItems = ['status' => 'eq.active'];
            $queries['inventory_total'] = ['inventory_items', ['select' => 'id', 'limit' => '1'] + $activeItems, 'count=exact'];
            $queries['inventory_equipment'] = ['inventory_items', ['select' => 'id', 'limit' => '1'] + $activeItems + ['item_type' => 'eq.equipment'], 'count=exact'];
            $queries['inventory_consumables'] = ['inventory_items', ['select' => 'id', 'limit' => '1'] + $activeItems + ['item_type' => 'eq.consumable'], 'count=exact'];
        }

        $reservationScope = $admin ? [] : ['requester_id' => 'eq.'.$userId];
        $reservationSelect = 'id,purpose,start_at,end_at,status,facilities(id,name,code)';

        // These reads are independent. Async count metadata is discarded for
        // the three widget pages, so they do not ask PostgREST for exact counts.
        $queries['current_reservations'] = ['reservations', [
            'select' => $reservationSelect,
            'status' => 'eq.approved',
            'start_at' => 'lte.'.$now,
            'end_at' => 'gte.'.$now,
            'order' => 'start_at.asc',
            'limit' => '5',
        ] + $reservationScope, 'return=representation'];
        $queries['upcoming_reservations'] = ['reservations', [
            'select' => $reservationSelect,
            'status' => 'in.(pending,approved)',
            'start_at' => 'gte.'.$now,
            'order' => 'start_at.asc',
            'limit' => '5',
        ] + $reservationScope, 'return=representation'];
        $queries['announcements'] = ['announcements', [
            'select' => 'id,title,content,category,published_at,expires_at',
            'status' => 'eq.published',
            'published_at' => 'lte.'.$now,
            'or' => '(expires_at.is.null,expires_at.gt.'.$now.')',
            'order' => 'published_at.desc',
            'limit' => '5',
        ], 'return=representation'];

        $responses = Http::pool(function (Pool $pool) use ($token, $queries) {
            $pending = [];
            foreach ($queries as $key => [$table, $query, $prefer]) {
                $pending[$key] = $this->poolRequest($pool, $token, $key, $table, $query, $prefer);
            }
            return $pending;
        });

        $metrics = [];
        if ($canViewInventory) {
            $metrics['inventory'] = [
                'total' => $this->totalFromContentRange($this->parseResponse($responses['inventory_total'])['range']),
                'equipment' => $this->totalFromContentRange($this->parseResponse($responses['inventory_equipment'])['range']),
                'consumables' => $this->totalFromContentRange($this->parseResponse($responses['inventory_consumables'])['range']),
            ];
        }

        return [
            'role' => $admin ? 'admin' : 'staff_sa',
            'metrics' => $metrics,
            'current_reservations' => $this->parseResponse($responses['current_reservations'])['rows'],
            'upcoming_reservations' => $this->parseResponse($responses['upcoming_reservations'])['rows'],
            'announcements' => $this->parseResponse($responses['announcements'])['rows'],
        ];
    }

    public function report(string $token, array $options): array
    {
        $definition = self::REPORTS[$options['report']] ?? null;
        if ($definition === null) throw ValidationException::withMessages(['report' => 'The requested report is not supported.']);
        $query = ['select' => '*', 'order' => $definition['date'].'.desc'];
        if ($options['from'] && $options['to']) $query['and'] = '('.$definition['date'].'.gte.'.$options['from'].','.$definition['date'].'.lte.'.$options['to'].')';
        elseif ($options['from']) $query[$definition['date']] = 'gte.'.$options['from'];
        elseif ($options['to']) $query[$definition['date']] = 'lte.'.$options['to'];
        if ($options['status'] && $definition['status']) $query['status'] = 'eq.'.$options['status'];
        if ($options['search'] && $definition['search']) $query[$definition['search']] = 'ilike.*'.str_replace(['%','_'], ['\\%','\\_'], $options['search']).'*';
        return $this->page($token, $definition['table'], $query, $options['page'], $options['per_page']);
    }

    public function activity(string $token, string $userId, bool $admin, array $options): array
    {
        $query = [
            'select' => 'id,user_id,action,module,record_id,metadata,created_at,profiles!activity_logs_user_id_fkey(id,full_name)',
            'order' => 'created_at.desc',
        ];
        if (!$admin) $query['user_id'] = 'eq.'.$userId;
        if ($options['module']) $query['module'] = 'eq.'.$options['module'];
        if ($options['action']) $query['action'] = 'ilike.*'.str_replace(['%','_'], ['\\%','\\_'], $options['action']).'*';
        if ($options['from'] && $options['to']) $query['and'] = '(created_at.gte.'.$options['from'].',created_at.lte.'.$options['to'].')';
        elseif ($options['from']) $query['created_at'] = 'gte.'.$options['from'];
        elseif ($options['to']) $query['created_at'] = 'lte.'.$options['to'];
        if ($admin && $options['user_id']) $query['user_id'] = 'eq.'.$options['user_id'];
        return $this->page($token, 'activity_logs', $query, $options['page'], $options['per_page']);
    }

    public function audit(string $token, array $options): array
    {
        $query = [
            'select' => 'id,user_id,table_name,record_id,action,created_at,profiles!audit_logs_user_id_fkey(id,full_name)',
            'order' => 'created_at.desc',
        ];
        if ($options['user_id']) $query['user_id'] = 'eq.'.$options['user_id'];
        if ($options['module']) $query['table_name'] = 'eq.'.$options['module'];
        if ($options['action']) $query['action'] = 'eq.'.strtoupper($options['action']);
        if ($options['from'] && $options['to']) $query['and'] = '(created_at.gte.'.$options['from'].',created_at.lte.'.$options['to'].')';
        elseif ($options['from']) $query['created_at'] = 'gte.'.$options['from'];
        elseif ($options['to']) $query['created_at'] = 'lte.'.$options['to'];
        return $this->page($token, 'audit_logs', $query, $options['page'], $options['per_page']);
    }
}
