// World/Sprite plus the interaction outline (UrdewValley/Interaction Outline) for upright sprites in the 3D world: a
// coloured ring one art pixel around the art and a translucent ring outside that. The quad grows by two art pixels on
// every side, so art touching its sprite's edge is outlined too. InteractionHighlighter swaps this material in for the
// player's target and sets the sprite's own rect and sizes per renderer, as for the 2D outline. The rings are unlit, so
// they read the same in sun and shadow, and fade with the sprite.
Shader "World/Sprite Outline"
{
    Properties
    {
        [PerRendererData] _MainTex ("Sprite sheet", 2D) = "white" {}
        _OutlineColor ("Outline Color", Color) = (1, 0.92, 0.55, 1)
        _OutlineShadowColor ("Outer Ring Color", Color) = (0, 0, 0, 0.5)
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Transparent" }
        Blend SrcAlpha OneMinusSrcAlpha
        Cull Off

        Pass
        {
            Name "PixelSpriteOutline"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_MainTex);
            SAMPLER(sampler_MainTex);
            half4 _OutlineColor, _OutlineShadowColor;
            // Set per renderer by InteractionHighlighter: the sprite's rect in its sheet (UV), its unflipped local min (xy)
            // and max (zw), and one texel in UV (xy) and one art pixel in local units (zw).
            float4 _SpriteUVRect, _SpriteLocalRect, _SpriteTexelSize;

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
                half4 color : COLOR;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 positionWS : TEXCOORD1;
                half4 color : COLOR;
            };

            Varyings Vertex(Attributes input)
            {
                float2 outward = sign(input.positionOS.xy - (_SpriteLocalRect.xy + _SpriteLocalRect.zw) * 0.5);
                input.positionOS.xy += outward * 2.0 * _SpriteTexelSize.zw;
                input.uv += outward * 2.0 * _SpriteTexelSize.xy;
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.uv = input.uv;
                output.color = input.color * unity_SpriteColor;
                return output;
            }

            bool InsideSprite(float2 uv) { return all(uv > _SpriteUVRect.xy) && all(uv < _SpriteUVRect.zw); }

            bool Opaque(float2 uv)
            {
                return InsideSprite(uv) && SAMPLE_TEXTURE2D_LOD(_MainTex, sampler_MainTex, uv, 0).a >= 0.5h;
            }

            half4 Ring(float2 uv)
            {
                float2 x = float2(_SpriteTexelSize.x, 0);
                float2 y = float2(0, _SpriteTexelSize.y);
                if (Opaque(uv + x) || Opaque(uv - x) || Opaque(uv + y) || Opaque(uv - y)) return _OutlineColor;
                if (Opaque(uv + 2 * x) || Opaque(uv - 2 * x) || Opaque(uv + 2 * y) || Opaque(uv - 2 * y) ||
                    Opaque(uv + x + y) || Opaque(uv + x - y) || Opaque(uv - x + y) || Opaque(uv - x - y))
                    return _OutlineShadowColor;
                return 0;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                if (Opaque(input.uv))
                {
                    PixelDitherClip(input.color.a, input.positionCS);
                    half3 color = PixelLoad(_MainTex, input.uv).rgb * input.color.rgb;
                    if (PixelInShadowAt(input.positionWS)) color *= _PixelShadowTint.rgb;
                    return half4(PixelDaylit(color, input.positionWS), 1);
                }
                half4 ring = Ring(input.uv);
                clip(ring.a - 0.001);
                return half4(PixelDaylit(ring.rgb, input.positionWS), ring.a * input.color.a);
            }
            ENDHLSL
        }
    }
}
