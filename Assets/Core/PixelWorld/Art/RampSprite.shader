// Draws upright sprites through palette ramps. _IndexMap is the sprite sheet converted to ramp and shade (alpha kept);
// transparent texels are cut out and the rest write depth, so terrain and other sprites hide them correctly.
// A sprite standing in a baked terrain shadow, judged at its ground point, is darker by whole shades.
Shader "PixelWorld/RampSprite"
{
    Properties
    {
        [PerRendererData] _MainTex ("Sprite sheet", 2D) = "white" {}
        [PerRendererData] _IndexMap ("Index sheet (R shade, G ramp, A alpha)", 2D) = "black" {}
        _ShadowShades ("Shades darker in cast shadow", Integer) = 2
    }

    SubShader
    {
        Tags { "RenderType" = "TransparentCutout" "RenderPipeline" = "UniversalPipeline" "Queue" = "AlphaTest" }
        Cull Off

        Pass
        {
            Name "RampSprite"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "PixelWorld.hlsl"

            TEXTURE2D(_IndexMap);

            CBUFFER_START(UnityPerMaterial)
                int _ShadowShades;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                nointerpolation float2 groundWS : TEXCOORD1;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionCS = TransformObjectToHClip(input.positionOS.xyz);
                output.uv = input.uv;
                output.groundWS = TransformObjectToWorld(float3(0, 0, 0)).xy;
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                float4 texel = PixelLoad(_IndexMap, input.uv);
                clip(texel.a - 0.5);
                int2 rampShade = PixelRampShade(texel);
                int shade = rampShade.y;
                if (PixelInCastShadow(input.groundWS))
                    shade -= _ShadowShades;
                return PixelPaletteColor(rampShade.x, shade);
            }
            ENDHLSL
        }
    }
}
