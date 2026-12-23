export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account_deletion_jobs: {
        Row: {
          attempts: number
          created_at: string
          error: string | null
          id: string
          lease_expires_at: string | null
          lease_owner: string | null
          next_retry_at: string
          resume_token_hash: string
          status: string
          step: string
          storage_plan_cursor: string | null
          storage_plan_done: boolean
          uid: string
          updated_at: string
        }
        Insert: {
          attempts?: number
          created_at?: string
          error?: string | null
          id?: string
          lease_expires_at?: string | null
          lease_owner?: string | null
          next_retry_at?: string
          resume_token_hash: string
          status?: string
          step?: string
          storage_plan_cursor?: string | null
          storage_plan_done?: boolean
          uid: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          created_at?: string
          error?: string | null
          id?: string
          lease_expires_at?: string | null
          lease_owner?: string | null
          next_retry_at?: string
          resume_token_hash?: string
          status?: string
          step?: string
          storage_plan_cursor?: string | null
          storage_plan_done?: boolean
          uid?: string
          updated_at?: string
        }
        Relationships: []
      }
      account_security_state: {
        Row: {
          account_key_epoch: number
          active_aik_public_key: Json | null
          backup_schema_min: number
          created_at: string
          updated_at: string
          user_id: string
        }
        Insert: {
          account_key_epoch?: number
          active_aik_public_key?: Json | null
          backup_schema_min?: number
          created_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          account_key_epoch?: number
          active_aik_public_key?: Json | null
          backup_schema_min?: number
          created_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_security_state_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_dedupe: {
        Row: {
          actor_id: string
          attempts: number
          channel: string
          created_at: string
          event_id: string
          event_kind: string
          last_error: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          next_retry_at: string
          payload: Json | null
          resource_id: string
          status: string
          updated_at: string
        }
        Insert: {
          actor_id: string
          attempts?: number
          channel?: string
          created_at?: string
          event_id: string
          event_kind: string
          last_error?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          next_retry_at?: string
          payload?: Json | null
          resource_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          actor_id?: string
          attempts?: number
          channel?: string
          created_at?: string
          event_id?: string
          event_kind?: string
          last_error?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          next_retry_at?: string
          payload?: Json | null
          resource_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      rate_limit_buckets: {
        Row: {
          count: number
          expires_at: string
          key: string
          window_started_at: string
        }
        Insert: {
          count: number
          expires_at: string
          key: string
          window_started_at: string
        }
        Update: {
          count?: number
          expires_at?: string
          key?: string
          window_started_at?: string
        }
        Relationships: []
      }
      storage_cleanup_jobs: {
        Row: {
          account_job_id: string | null
          attempts: number
          bucket_id: string
          conv_id: string | null
          created_at: string
          error: string | null
          id: string
          lease_expires_at: string | null
          lease_owner: string | null
          message_id: string | null
          next_retry_at: string
          prefix: string
          status: string
          updated_at: string
        }
        Insert: {
          account_job_id?: string | null
          attempts?: number
          bucket_id?: string
          conv_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          lease_expires_at?: string | null
          lease_owner?: string | null
          message_id?: string | null
          next_retry_at?: string
          prefix: string
          status?: string
          updated_at?: string
        }
        Update: {
          account_job_id?: string | null
          attempts?: number
          bucket_id?: string
          conv_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          lease_expires_at?: string | null
          lease_owner?: string | null
          message_id?: string | null
          next_retry_at?: string
          prefix?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "storage_cleanup_jobs_account_job_id_fkey"
            columns: ["account_job_id"]
            isOneToOne: false
            referencedRelation: "account_deletion_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      approved_contacts: {
        Row: {
          approved_by: string | null
          child_id: string
          contact_id: string
          created_at: string
        }
        Insert: {
          approved_by?: string | null
          child_id: string
          contact_id: string
          created_at?: string
        }
        Update: {
          approved_by?: string | null
          child_id?: string
          contact_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "approved_contacts_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approved_contacts_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approved_contacts_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      call_logs: {
        Row: {
          answered_at: string | null
          callee_id: string
          caller_id: string
          conversation_id: string
          ended_at: string | null
          id: string
          media: string
          started_at: string
          status: string
        }
        Insert: {
          answered_at?: string | null
          callee_id: string
          caller_id: string
          conversation_id: string
          ended_at?: string | null
          id?: string
          media: string
          started_at?: string
          status: string
        }
        Update: {
          answered_at?: string | null
          callee_id?: string
          caller_id?: string
          conversation_id?: string
          ended_at?: string | null
          id?: string
          media?: string
          started_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "call_logs_callee_id_fkey"
            columns: ["callee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_logs_caller_id_fkey"
            columns: ["caller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_logs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      child_controls: {
        Row: {
          calls_enabled: boolean
          child_id: string
          content_filter_enabled: boolean
          games_enabled: boolean
          quiet_days: number[] | null
          quiet_from: string | null
          quiet_hours_enabled: boolean
          quiet_timezone: string
          quiet_to: string | null
          screen_time_enabled: boolean
          screen_time_minutes: number | null
          show_monitoring_banner: boolean
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          calls_enabled?: boolean
          child_id: string
          content_filter_enabled?: boolean
          games_enabled?: boolean
          quiet_days?: number[] | null
          quiet_from?: string | null
          quiet_hours_enabled?: boolean
          quiet_timezone?: string
          quiet_to?: string | null
          screen_time_enabled?: boolean
          screen_time_minutes?: number | null
          show_monitoring_banner?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          calls_enabled?: boolean
          child_id?: string
          content_filter_enabled?: boolean
          games_enabled?: boolean
          quiet_days?: number[] | null
          quiet_from?: string | null
          quiet_hours_enabled?: boolean
          quiet_timezone?: string
          quiet_to?: string | null
          screen_time_enabled?: boolean
          screen_time_minutes?: number | null
          show_monitoring_banner?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "child_controls_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "child_controls_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      child_usage_daily: {
        Row: {
          child_id: string
          date: string
          minutes: number
        }
        Insert: {
          child_id: string
          date: string
          minutes?: number
        }
        Update: {
          child_id?: string
          date?: string
          minutes?: number
        }
        Relationships: [
          {
            foreignKeyName: "child_usage_daily_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_requests: {
        Row: {
          child_id: string
          contact_id: string
          conversation_id: string | null
          decided_at: string | null
          decided_by: string | null
          id: string
          requested_at: string
          status: string
        }
        Insert: {
          child_id: string
          contact_id: string
          conversation_id?: string | null
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          requested_at?: string
          status?: string
        }
        Update: {
          child_id?: string
          contact_id?: string
          conversation_id?: string | null
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          requested_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "contact_requests_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_requests_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_requests_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_member_keys: {
        Row: {
          audience_id: string
          conversation_id: string
          created_at: string
          iv: string
          key_version: number
          owner_id: string
          wrapped_key: string
        }
        Insert: {
          audience_id: string
          conversation_id: string
          created_at?: string
          iv: string
          key_version?: number
          owner_id: string
          wrapped_key: string
        }
        Update: {
          audience_id?: string
          conversation_id?: string
          created_at?: string
          iv?: string
          key_version?: number
          owner_id?: string
          wrapped_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_member_keys_audience_id_fkey"
            columns: ["audience_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_member_keys_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_member_keys_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_members: {
        Row: {
          conversation_id: string
          joined_at: string
          last_read_at: string | null
          muted: boolean
          nickname: string | null
          role: string
          user_id: string
        }
        Insert: {
          conversation_id: string
          joined_at?: string
          last_read_at?: string | null
          muted?: boolean
          nickname?: string | null
          role?: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          joined_at?: string
          last_read_at?: string | null
          muted?: boolean
          nickname?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_members_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          approval_pending: boolean
          avatar_emoji: string | null
          avatar_url: string | null
          created_at: string
          created_by: string | null
          disappearing_after: string | null
          dm_key: string | null
          id: string
          last_message_at: string | null
          name: string | null
          theme_color: string
          type: string
        }
        Insert: {
          approval_pending?: boolean
          avatar_emoji?: string | null
          avatar_url?: string | null
          created_at?: string
          created_by?: string | null
          disappearing_after?: string | null
          dm_key?: string | null
          id?: string
          last_message_at?: string | null
          name?: string | null
          theme_color?: string
          type: string
        }
        Update: {
          approval_pending?: boolean
          avatar_emoji?: string | null
          avatar_url?: string | null
          created_at?: string
          created_by?: string | null
          disappearing_after?: string | null
          dm_key?: string | null
          id?: string
          last_message_at?: string | null
          name?: string | null
          theme_color?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      crypto_devices: {
        Row: {
          agreement_public_key: Json
          aik_epoch: number
          cert_created_at_unix: number
          cert_expires_at_unix: number
          cert_serial: number
          certificate_payload: Json
          certificate_signature: string
          created_at: string
          device_label: string | null
          enrollment_method: string
          id: string
          last_seen_at: string | null
          platform: string | null
          revocation_reason: string | null
          revoked_at: string | null
          revoked_by_device_id: string | null
          signing_public_key: Json
          status: string
          suite: string
          updated_at: string
          user_id: string
        }
        Insert: {
          agreement_public_key: Json
          aik_epoch: number
          cert_created_at_unix: number
          cert_expires_at_unix: number
          cert_serial: number
          certificate_payload: Json
          certificate_signature: string
          created_at?: string
          device_label?: string | null
          enrollment_method: string
          id?: string
          last_seen_at?: string | null
          platform?: string | null
          revocation_reason?: string | null
          revoked_at?: string | null
          revoked_by_device_id?: string | null
          signing_public_key: Json
          status?: string
          suite: string
          updated_at?: string
          user_id: string
        }
        Update: {
          agreement_public_key?: Json
          aik_epoch?: number
          cert_created_at_unix?: number
          cert_expires_at_unix?: number
          cert_serial?: number
          certificate_payload?: Json
          certificate_signature?: string
          created_at?: string
          device_label?: string | null
          enrollment_method?: string
          id?: string
          last_seen_at?: string | null
          platform?: string | null
          revocation_reason?: string | null
          revoked_at?: string | null
          revoked_by_device_id?: string | null
          signing_public_key?: Json
          status?: string
          suite?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crypto_devices_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      families: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          invite_code: string | null
          invite_expires_at: string | null
          name: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          invite_code?: string | null
          invite_expires_at?: string | null
          name?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          invite_code?: string | null
          invite_expires_at?: string | null
          name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "families_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      family_invites: {
        Row: {
          created_at: string
          expires_at: string
          family_id: string
          id: string
          invitee_id: string
          inviter_id: string
          responded_at: string | null
          role_to_assign: string
          status: string
        }
        Insert: {
          created_at?: string
          expires_at?: string
          family_id: string
          id?: string
          invitee_id: string
          inviter_id: string
          responded_at?: string | null
          role_to_assign: string
          status?: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          family_id?: string
          id?: string
          invitee_id?: string
          inviter_id?: string
          responded_at?: string | null
          role_to_assign?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_invites_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_invites_invitee_id_fkey"
            columns: ["invitee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_invites_inviter_id_fkey"
            columns: ["inviter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      family_members: {
        Row: {
          added_at: string
          family_id: string
          parent_title: string | null
          role: string
          user_id: string
        }
        Insert: {
          added_at?: string
          family_id: string
          parent_title?: string | null
          role: string
          user_id: string
        }
        Update: {
          added_at?: string
          family_id?: string
          parent_title?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_members_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      family_recovery_codes: {
        Row: {
          created_at: string
          fail_count: number
          fail_step: number
          family_id: string
          last_used_step: number | null
          secret: string
          secret_ref: string | null
        }
        Insert: {
          created_at?: string
          fail_count?: number
          fail_step?: number
          family_id: string
          last_used_step?: number | null
          secret: string
          secret_ref?: string | null
        }
        Update: {
          created_at?: string
          fail_count?: number
          fail_step?: number
          family_id?: string
          last_used_step?: number | null
          secret?: string
          secret_ref?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "family_recovery_codes_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: true
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      game_moves: {
        Row: {
          conversation_id: string | null
          created_at: string
          kind: string
          payload: Json
          player_id: string
          seq: number
          session_id: string
        }
        Insert: {
          conversation_id?: string | null
          created_at?: string
          kind?: string
          payload: Json
          player_id: string
          seq: number
          session_id: string
        }
        Update: {
          conversation_id?: string | null
          created_at?: string
          kind?: string
          payload?: Json
          player_id?: string
          seq?: number
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_moves_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_moves_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_moves_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "game_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      game_scores: {
        Row: {
          created_at: string
          game_type: string
          id: string
          meta: Json | null
          score: number
          user_id: string
        }
        Insert: {
          created_at?: string
          game_type: string
          id?: string
          meta?: Json | null
          score: number
          user_id: string
        }
        Update: {
          created_at?: string
          game_type?: string
          id?: string
          meta?: Json | null
          score?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_scores_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      game_sessions: {
        Row: {
          config: Json | null
          conversation_id: string | null
          created_at: string
          created_by: string
          finished_at: string | null
          game_type: string
          id: string
          join_mode: string
          p1_id: string
          p2_id: string | null
          result: string | null
          seed: number | null
          started_at: string | null
          status: string
          visibility: string
          winner_id: string | null
        }
        Insert: {
          config?: Json | null
          conversation_id?: string | null
          created_at?: string
          created_by: string
          finished_at?: string | null
          game_type: string
          id?: string
          join_mode?: string
          p1_id: string
          p2_id?: string | null
          result?: string | null
          seed?: number | null
          started_at?: string | null
          status?: string
          visibility?: string
          winner_id?: string | null
        }
        Update: {
          config?: Json | null
          conversation_id?: string | null
          created_at?: string
          created_by?: string
          finished_at?: string | null
          game_type?: string
          id?: string
          join_mode?: string
          p1_id?: string
          p2_id?: string | null
          result?: string | null
          seed?: number | null
          started_at?: string | null
          status?: string
          visibility?: string
          winner_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "game_sessions_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_sessions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_sessions_p1_id_fkey"
            columns: ["p1_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_sessions_p2_id_fkey"
            columns: ["p2_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_sessions_winner_id_fkey"
            columns: ["winner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      key_reset_requests: {
        Row: {
          approver_id: string | null
          created_at: string
          id: string
          ready_at: string
          requested_at: string
          resolved_at: string | null
          revocation_pending: boolean
          sessions_revoked_at: string | null
          status: string
          user_id: string
        }
        Insert: {
          approver_id?: string | null
          created_at?: string
          id?: string
          ready_at?: string
          requested_at?: string
          resolved_at?: string | null
          revocation_pending?: boolean
          sessions_revoked_at?: string | null
          status?: string
          user_id: string
        }
        Update: {
          approver_id?: string | null
          created_at?: string
          id?: string
          ready_at?: string
          requested_at?: string
          resolved_at?: string | null
          revocation_pending?: boolean
          sessions_revoked_at?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "key_reset_requests_approver_id_fkey"
            columns: ["approver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "key_reset_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      message_reactions: {
        Row: {
          conv_id: string
          created_at: string
          emoji: string
          message_id: string
          user_id: string
        }
        Insert: {
          conv_id: string
          created_at?: string
          emoji: string
          message_id: string
          user_id: string
        }
        Update: {
          conv_id?: string
          created_at?: string
          emoji?: string
          message_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_reactions_conv_id_fkey"
            columns: ["conv_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reactions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          ciphertext: string
          conversation_id: string
          created_at: string
          deleted_at: string | null
          edited_at: string | null
          expires_at: string | null
          id: string
          iv: string
          key_version: number
          message_type: string
          sender_id: string
        }
        Insert: {
          ciphertext: string
          conversation_id: string
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          expires_at?: string | null
          id?: string
          iv: string
          key_version: number
          message_type?: string
          sender_id: string
        }
        Update: {
          ciphertext?: string
          conversation_id?: string
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          expires_at?: string | null
          id?: string
          iv?: string
          key_version?: number
          message_type?: string
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notify_tokens: {
        Row: {
          created_at: string
          label: string | null
          token: string
          user_id: string
        }
        Insert: {
          created_at?: string
          label?: string | null
          token: string
          user_id: string
        }
        Update: {
          created_at?: string
          label?: string | null
          token?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notify_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pinned_messages: {
        Row: {
          conversation_id: string
          message_id: string
          pinned_at: string
          pinned_by: string
        }
        Insert: {
          conversation_id: string
          message_id: string
          pinned_at?: string
          pinned_by: string
        }
        Update: {
          conversation_id?: string
          message_id?: string
          pinned_at?: string
          pinned_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "pinned_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pinned_messages_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pinned_messages_pinned_by_fkey"
            columns: ["pinned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          about: string | null
          avatar_bg: string | null
          avatar_emoji: string | null
          avatar_url: string | null
          created_at: string
          display_name: string | null
          id: string
          identity_public_key: Json | null
          notify_prefs: Json | null
          parent_verified: boolean
          parent_verified_at: string | null
          parent_verified_method: string | null
          send_read_receipts: boolean
          send_typing: boolean
          show_presence: boolean
          username: string
        }
        Insert: {
          about?: string | null
          avatar_bg?: string | null
          avatar_emoji?: string | null
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          identity_public_key?: Json | null
          notify_prefs?: Json | null
          parent_verified?: boolean
          parent_verified_at?: string | null
          parent_verified_method?: string | null
          send_read_receipts?: boolean
          send_typing?: boolean
          show_presence?: boolean
          username: string
        }
        Update: {
          about?: string | null
          avatar_bg?: string | null
          avatar_emoji?: string | null
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          identity_public_key?: Json | null
          notify_prefs?: Json | null
          parent_verified?: boolean
          parent_verified_at?: string | null
          parent_verified_method?: string | null
          send_read_receipts?: boolean
          send_typing?: boolean
          show_presence?: boolean
          username?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          device_label: string | null
          endpoint: string
          id: string
          last_used_at: string | null
          p256dh: string
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          device_label?: string | null
          endpoint: string
          id?: string
          last_used_at?: string | null
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          device_label?: string | null
          endpoint?: string
          id?: string
          last_used_at?: string | null
          p256dh?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      recovery_backups: {
        Row: {
          account_key_epoch: number
          activated_at: string | null
          ciphertext: string
          created_at: string
          credential_id: string | null
          envelope_version: number
          id: string
          iv: string
          kdf_iterations: number | null
          kdf_salt: string
          payload_version: number
          pending_expires_at: string | null
          replaces_backup_id: string | null
          status: string
          suite: string
          updated_at: string
          user_id: string
          wrap_method: string
        }
        Insert: {
          account_key_epoch: number
          activated_at?: string | null
          ciphertext: string
          created_at?: string
          credential_id?: string | null
          envelope_version?: number
          id: string
          iv: string
          kdf_iterations?: number | null
          kdf_salt: string
          payload_version?: number
          pending_expires_at?: string | null
          replaces_backup_id?: string | null
          status?: string
          suite?: string
          updated_at?: string
          user_id: string
          wrap_method: string
        }
        Update: {
          account_key_epoch?: number
          activated_at?: string | null
          ciphertext?: string
          created_at?: string
          credential_id?: string | null
          envelope_version?: number
          id?: string
          iv?: string
          kdf_iterations?: number | null
          kdf_salt?: string
          payload_version?: number
          pending_expires_at?: string | null
          replaces_backup_id?: string | null
          status?: string
          suite?: string
          updated_at?: string
          user_id?: string
          wrap_method?: string
        }
        Relationships: [
          {
            foreignKeyName: "recovery_backups_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
        }
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_key_backups: {
        Row: {
          credential_id: string
          encrypted_private_key: string
          iv: string
          kdf_salt: string | null
          updated_at: string
          user_id: string
          wrap_method: string
        }
        Insert: {
          credential_id?: string
          encrypted_private_key: string
          iv: string
          kdf_salt?: string | null
          updated_at?: string
          user_id: string
          wrap_method: string
        }
        Update: {
          credential_id?: string
          encrypted_private_key?: string
          iv?: string
          kdf_salt?: string | null
          updated_at?: string
          user_id?: string
          wrap_method?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_key_backups_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_reports: {
        Row: {
          created_at: string
          id: string
          note: string | null
          reason: string
          reporter_id: string
          status: string
          target_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          note?: string | null
          reason: string
          reporter_id: string
          status?: string
          target_id: string
        }
        Update: {
          created_at?: string
          id?: string
          note?: string | null
          reason?: string
          reporter_id?: string
          status?: string
          target_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_reports_target_id_fkey"
            columns: ["target_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      webauthn_challenges: {
        Row: {
          challenge: string
          expires_at: string
          type: string
          user_id: string
        }
        Insert: {
          challenge: string
          expires_at: string
          type: string
          user_id: string
        }
        Update: {
          challenge?: string
          expires_at?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webauthn_challenges_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      webauthn_credentials: {
        Row: {
          counter: number
          created_at: string
          credential_id: string
          device_name: string | null
          id: string
          last_used_at: string | null
          public_key: string
          transports: string[] | null
          user_id: string
        }
        Insert: {
          counter?: number
          created_at?: string
          credential_id: string
          device_name?: string | null
          id?: string
          last_used_at?: string | null
          public_key: string
          transports?: string[] | null
          user_id: string
        }
        Update: {
          counter?: number
          created_at?: string
          credential_id?: string
          device_name?: string | null
          id?: string
          last_used_at?: string | null
          public_key?: string
          transports?: string[] | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webauthn_credentials_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      unread_counts: {
        Row: {
          conversation_id: string | null
          unread: number | null
          user_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversation_members_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      // Hand-maintained for migrations 0046–0051 pending remote apply/typegen.
      append_game_move: {
        Args: { p_session_id: string; p_kind: string; p_payload: Json }
        Returns: Database["public"]["Tables"]["game_moves"]["Row"]
      }
      assert_child_recovery_request: {
        Args: { p_family: string; p_requester: string }
        Returns: undefined
      }
      bump_webauthn_counter: {
        Args: { p_credential_id: string; p_new_counter: number }
        Returns: boolean
      }
      claim_notification_event: {
        Args: {
          p_event_id: string
          p_kind: string
          p_actor_id: string
          p_resource_id: string
          p_payload?: Json | null
        }
        Returns: {
          claimed: boolean
          status: string
          retry_after_sec: number
        }
      }
      complete_notification_event: {
        Args: {
          p_event_id: string
          p_worker: string
          p_outcome: string
          p_error?: string | null
        }
        Returns: Database["public"]["Tables"]["notification_dedupe"]["Row"]
      }
      consume_rate_limit: {
        Args: { p_key: string; p_limit: number; p_window_ms: number }
        Returns: Array<{ allowed: boolean; retry_after_sec: number }>
      }
      consume_recovery_step: {
        Args: { p_family: string; p_step: number }
        Returns: boolean
      }
      decide_contact_request: {
        Args: { p_request_id: string; p_decision: string }
        Returns: undefined
      }
      decide_family_invite: {
        Args: { p_invite: string; p_decision: string }
        Returns: string
      }
      delete_webauthn_credential: {
        Args: { p_user_id: string; p_credential_id: string }
        Returns: Array<{
          removed: boolean
          removed_backup: boolean
          remaining: number | null
          remaining_backups: number | null
          has_passphrase_backup: boolean | null
        }>
      }
      execute_key_reset: {
        Args: { p_request_id: string; p_user_id: string }
        Returns: Array<{
          request_status: string
          did_execute: boolean
          revocation_pending: boolean
        }>
      }
      mark_key_reset_sessions_revoked: {
        Args: { p_request_id: string; p_user_id: string }
        Returns: undefined
      }
      msg_insert_guarded: {
        Args: {
          p_id: string
          p_conversation_id: string
          p_ciphertext: string
          p_iv: string
          p_key_version: number
          p_message_type: string
          p_created_at: string
          p_expected_audience_fingerprint: string
        }
        Returns: {
          status: "inserted" | "already_present" | "stale" | "conflict"
          reason: string | null
          row: Message | null
        }
      }
      msg_update_guarded: {
        Args: {
          p_id: string
          p_ciphertext: string
          p_iv: string
          p_key_version: number
          p_edited_at: string
          p_expected_previous_edited_at?: string | null
          p_expected_audience_fingerprint: string
        }
        Returns: {
          status: "updated" | "already_applied" | "stale" | "conflict"
          reason: string | null
          row: Message | null
        }
      }
      next_due_notification_events: {
        Args: {
          p_worker: string
          p_limit?: number
          p_lease_seconds?: number
        }
        Returns: Array<Database["public"]["Tables"]["notification_dedupe"]["Row"]>
      }
      pc_account_deletion_active: {
        Args: { p_uid: string }
        Returns: boolean
      }
      pc_account_delete_public_data: {
        Args: { p_job: string; p_worker: string }
        Returns: Database["public"]["Tables"]["account_deletion_jobs"]["Row"]
      }
      pc_account_storage_open_count: {
        Args: { p_job: string; p_worker: string }
        Returns: number
      }
      pc_advance_account_deletion: {
        Args: { p_job: string; p_worker: string; p_expected: string }
        Returns: Database["public"]["Tables"]["account_deletion_jobs"]["Row"]
      }
      pc_claim_account_deletion: {
        Args: { p_job: string; p_resume_token_hash: string; p_worker: string }
        Returns: Database["public"]["Tables"]["account_deletion_jobs"]["Row"]
      }
      pc_claim_next_account_deletion: {
        Args: { p_worker: string }
        Returns: Database["public"]["Tables"]["account_deletion_jobs"]["Row"]
      }
      pc_claim_next_storage_cleanup: {
        Args: { p_worker: string; p_account?: string | null }
        Returns: Database["public"]["Tables"]["storage_cleanup_jobs"]["Row"]
      }
      pc_defer_account_deletion: {
        Args: { p_job: string; p_worker: string; p_delay_seconds?: number }
        Returns: Database["public"]["Tables"]["account_deletion_jobs"]["Row"]
      }
      pc_fail_account_deletion: {
        Args: {
          p_job: string
          p_worker: string
          p_error: string
          p_failed_step?: string | null
        }
        Returns: Database["public"]["Tables"]["account_deletion_jobs"]["Row"]
      }
      pc_finish_storage_cleanup: {
        Args: {
          p_job: string
          p_worker: string
          p_outcome: string
          p_error?: string | null
        }
        Returns: Database["public"]["Tables"]["storage_cleanup_jobs"]["Row"]
      }
      pc_plan_account_storage: {
        Args: { p_job: string; p_worker: string; p_limit?: number }
        Returns: number
      }
      pc_request_account_deletion: {
        Args: { p_uid: string; p_resume_token_hash: string }
        Returns: Database["public"]["Tables"]["account_deletion_jobs"]["Row"]
      }
      redeem_family_code: { Args: { p_code: string }; Returns: string }
      approve_key_reset: { Args: { p_req: string }; Returns: undefined }
      bump_recovery_fail: {
        Args: { p_family: string; p_step: number }
        Returns: number
      }
      calls_allowed: { Args: { p_uid: string }; Returns: boolean }
      deny_key_reset: { Args: { p_req: string }; Returns: undefined }
      get_directory_profiles: {
        Args: { p_query?: string }
        Returns: Array<{
          id: string
          username: string
          display_name: string | null
          avatar_emoji: string | null
          avatar_bg: string | null
        }>
      }
      get_family_invite_code: {
        Args: { p_family: string }
        Returns: Array<{ code: string | null; expires_at: string | null }>
      }
      get_or_create_dm: { Args: { p_peer: string }; Returns: string }
      games_allowed: { Args: { p_uid: string }; Returns: boolean }
      is_approved_contact: {
        Args: { p_child: string; p_contact: string }
        Returns: boolean
      }
      is_blocked_in_dm: {
        Args: { p_conv: string; p_uid?: string }
        Returns: boolean
      }
      is_child: { Args: { p_uid?: string }; Returns: boolean }
      is_conv_approval_pending: { Args: { p_conv: string }; Returns: boolean }
      is_conv_creator: {
        Args: { p_conv: string; p_uid?: string }
        Returns: boolean
      }
      is_conv_member: {
        Args: { p_conv: string; p_uid?: string }
        Returns: boolean
      }
      is_family_member: {
        Args: { p_family: string; p_uid?: string }
        Returns: boolean
      }
      is_family_parent: {
        Args: { p_family: string; p_uid?: string }
        Returns: boolean
      }
      is_game_lobby_peer: { Args: { p_creator: string }; Returns: boolean }
      is_parent_of: {
        Args: { p_child: string; p_parent: string }
        Returns: boolean
      }
      is_parent_of_member: {
        Args: { p_conv: string; p_parent?: string }
        Returns: boolean
      }
      is_quiet_blocked: { Args: { p_uid?: string }; Returns: boolean }
      pc_daily_retention: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      pc_totp_secret_get: { Args: { p_family: string }; Returns: string }
      pc_totp_secret_put: {
        Args: { p_family: string; p_secret: string }
        Returns: undefined
      }
      request_group_member: {
        Args: { p_conv: string; p_user: string }
        Returns: undefined
      }
      same_family: { Args: { p_a: string; p_b?: string }; Returns: boolean }
      set_conv_last_read: { Args: { p_conv: string }; Returns: undefined }
      set_conv_muted: {
        Args: { p_conv: string; p_muted: boolean }
        Returns: undefined
      }
      set_conv_nickname: {
        Args: { p_conv: string; p_nickname: string; p_target: string }
        Returns: undefined
      }
      set_disappearing: {
        Args: { p_conv: string; p_after: string }
        Returns: undefined
      }
      set_own_parent_title: { Args: { p_title: string }; Returns: undefined }
      shares_conversation_with: {
        Args: { p_me?: string; p_other: string }
        Returns: boolean
      }
      touch_usage: { Args: { p_delta: number }; Returns: undefined }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

// ── Convenience row aliases — HAND-MAINTAINED, giữ lại khi regen file ──────
// Codebase import tên ngắn (import { Message } from "@/types/database").
// Supabase CLI chỉ gen Tables<T>/Insert/Update — phần này tự bảo trì.

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type Family = Database["public"]["Tables"]["families"]["Row"];
export type FamilyMember = Database["public"]["Tables"]["family_members"]["Row"];
export type FamilyRecoveryCode =
  Database["public"]["Tables"]["family_recovery_codes"]["Row"];
export type ChildControls = Database["public"]["Tables"]["child_controls"]["Row"];
export type ContactRequest = Database["public"]["Tables"]["contact_requests"]["Row"];
export type Conversation = Database["public"]["Tables"]["conversations"]["Row"];
export type ConversationMember =
  Database["public"]["Tables"]["conversation_members"]["Row"];
/** PK composite của conversation_members — Dexie key. */
export type ConversationMemberKey = Pick<
  ConversationMember,
  "conversation_id" | "user_id"
>;
export type Message = Database["public"]["Tables"]["messages"]["Row"];
export type MessageReaction =
  Database["public"]["Tables"]["message_reactions"]["Row"];
export type CallLog = Database["public"]["Tables"]["call_logs"]["Row"];
export type GameSessionRow = Database["public"]["Tables"]["game_sessions"]["Row"];
export type GameMoveRow = Database["public"]["Tables"]["game_moves"]["Row"];
