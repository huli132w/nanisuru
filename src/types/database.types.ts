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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      device_tokens: {
        Row: {
          channel: string
          endpoint_or_token: string
          id: string
          subscription_payload: Json | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          endpoint_or_token: string
          id?: string
          subscription_payload?: Json | null
          updated_at?: string
          user_id: string
        }
        Update: {
          channel?: string
          endpoint_or_token?: string
          id?: string
          subscription_payload?: Json | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "device_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      event_availabilities: {
        Row: {
          end_at: string
          event_id: string
          id: string
          start_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          end_at: string
          event_id: string
          id?: string
          start_at: string
          user_id: string
        }
        Update: {
          end_at?: string
          event_id?: string
          id?: string
          start_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_availabilities_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_availabilities_participant_fk"
            columns: ["event_id", "user_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["event_id", "user_id"]
          },
          {
            foreignKeyName: "event_availabilities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      event_messages: {
        Row: {
          content: string
          created_at: string
          event_id: string
          id: string
          msg_type: string
          sender_id: string | null
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          event_id: string
          id?: string
          msg_type?: string
          sender_id?: string | null
        }
        Update: {
          content?: string
          created_at?: string
          event_id?: string
          id?: string
          msg_type?: string
          sender_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "event_messages_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      event_participants: {
        Row: {
          event_id: string
          is_muted: boolean
          joined_at: string
          role: string
          rsvp_status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          is_muted?: boolean
          joined_at?: string
          role?: string
          rsvp_status?: string
          user_id: string
        }
        Update: {
          event_id?: string
          is_muted?: boolean
          joined_at?: string
          role?: string
          rsvp_status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_participants_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          date_range_end: string | null
          date_range_start: string | null
          deadline_notified_at: string | null
          discord_thread_id: string | null
          expected_duration_minutes: number | null
          final_end_at: string | null
          final_start_at: string | null
          host_id: string
          id: string
          invite_code: string
          location: string
          max_participants: number | null
          min_participants: number | null
          mode: string
          notes: string
          reminder_offsets_minutes: number[]
          sent_reminder_offsets: number[]
          status: string
          tags: string[]
          target_participants: number | null
          title: string
          voting_deadline: string | null
        }
        ComputedFields: never
        Insert: {
          date_range_end?: string | null
          date_range_start?: string | null
          deadline_notified_at?: string | null
          discord_thread_id?: string | null
          expected_duration_minutes?: number | null
          final_end_at?: string | null
          final_start_at?: string | null
          host_id: string
          id?: string
          invite_code?: string
          location?: string
          max_participants?: number | null
          min_participants?: number | null
          mode: string
          notes?: string
          reminder_offsets_minutes?: number[]
          sent_reminder_offsets?: number[]
          status: string
          tags?: string[]
          target_participants?: number | null
          title: string
          voting_deadline?: string | null
        }
        Update: {
          date_range_end?: string | null
          date_range_start?: string | null
          deadline_notified_at?: string | null
          discord_thread_id?: string | null
          expected_duration_minutes?: number | null
          final_end_at?: string | null
          final_start_at?: string | null
          host_id?: string
          id?: string
          invite_code?: string
          location?: string
          max_participants?: number | null
          min_participants?: number | null
          mode?: string
          notes?: string
          reminder_offsets_minutes?: number[]
          sent_reminder_offsets?: number[]
          status?: string
          tags?: string[]
          target_participants?: number | null
          title?: string
          voting_deadline?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "events_host_id_fkey"
            columns: ["host_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      friendships: {
        Row: {
          created_at: string
          requester_id: string
          status: string
          user_a_id: string
          user_b_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          requester_id: string
          status?: string
          user_a_id: string
          user_b_id: string
        }
        Update: {
          created_at?: string
          requester_id?: string
          status?: string
          user_a_id?: string
          user_b_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "friendships_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_user_a_id_fkey"
            columns: ["user_a_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_user_b_id_fkey"
            columns: ["user_b_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          discord_user_id: string | null
          display_name: string
          friend_code: string
          id: string
          notification_prefs: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          discord_user_id?: string | null
          display_name?: string
          friend_code: string
          id: string
          notification_prefs?: NonNullable<Json>
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          discord_user_id?: string | null
          display_name?: string
          friend_code?: string
          id?: string
          notification_prefs?: NonNullable<Json>
        }
        Relationships: []
      }
      user_default_availabilities: {
        Row: {
          day_of_week: number | null
          end_time: string
          id: string
          specific_date: string | null
          start_time: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          day_of_week?: number | null
          end_time: string
          id?: string
          specific_date?: string | null
          start_time: string
          user_id: string
        }
        Update: {
          day_of_week?: number | null
          end_time?: string
          id?: string
          specific_date?: string | null
          start_time?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_default_availabilities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      can_view_profile: {
        Args: { p_target_user_id: string; p_viewer_id?: string }
        Returns: boolean
      }
      finalize_poll_event: {
        Args: { end_at: string; event_id: string; start_at: string }
        Returns: {
          date_range_end: string | null
          date_range_start: string | null
          deadline_notified_at: string | null
          discord_thread_id: string | null
          expected_duration_minutes: number | null
          final_end_at: string | null
          final_start_at: string | null
          host_id: string
          id: string
          invite_code: string
          location: string
          max_participants: number | null
          min_participants: number | null
          mode: string
          notes: string
          reminder_offsets_minutes: number[]
          sent_reminder_offsets: number[]
          status: string
          tags: string[]
          target_participants: number | null
          title: string
          voting_deadline: string | null
        }
        SetofOptions: {
          from: "*"
          to: "events"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      generate_random_code: { Args: { p_length: number }; Returns: string }
      generate_unique_friend_code: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_event_heatmap: {
        Args: { event_id: string }
        Returns: {
          available_count: number
          slot_end: string
          slot_start: string
          user_ids: string[]
        }[]
      }
      is_event_host: {
        Args: { p_event_id: string; p_user_id?: string }
        Returns: boolean
      }
      is_event_participant: {
        Args: { p_event_id: string; p_user_id?: string }
        Returns: boolean
      }
      join_event_by_code: { Args: { code: string }; Returns: string }
      join_instant_event: { Args: { event_id: string }; Returns: Json }
      keep_alive_ping: { Args: Record<PropertyKey, never>; Returns: Json }
      preview_event_by_code: {
        Args: { code: string }
        Returns: {
          host_display_name: string
          location: string
          mode: string
          participant_count: number
          title: string
        }[]
      }
      replace_my_availabilities: {
        Args: { event_id: string; slots: Json }
        Returns: number
      }
      send_friend_request_by_code: { Args: { code: string }; Returns: Json }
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
