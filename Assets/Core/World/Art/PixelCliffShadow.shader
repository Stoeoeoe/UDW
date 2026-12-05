// Darkens what lies under cliff outlines and foot shadows (CliffMeshBuilder, submesh 1): outlines (UV y below 1) by the
// outline tint, shadows by the shadow tint, where the vertex alpha is at least a half. Proof of concept.
Shader "World/Cliff Shadow"
{
    Properties
    {
        _OutlineTint ("Outline tint", Color) = (0.6, 0.62, 0.76, 1)
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry+10" }

        Pass
        {
            Name "PixelCliffShadow"
            Tags { "LightMode" = "UniversalForward" }
            Cull Off
            ZWrite Off
            Blend DstColor Zero

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            struct Attributes
            {
                float4 positionOS : POSITION;
                half4 color : COLOR;
                float2 uv : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                half4 color : COLOR;
                float2 uv : TEXCOORD0;
            };

            half4 _OutlineTint;

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionCS = TransformObjectToHClip(input.positionOS.xyz);
                output.color = input.color;
                output.uv = input.uv;
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                if (input.color.a < 0.5) discard;
                return half4(input.uv.y < 1 ? _OutlineTint.rgb : _PixelShadowTint.rgb, 1);
            }
            ENDHLSL
        }
    }
}
